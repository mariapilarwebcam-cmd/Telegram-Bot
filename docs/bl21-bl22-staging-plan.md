> **Estado vigente — 26/11/2026.** Base oficial: e3a1aa8525868416f19740a5a442183c5acf0457; rama release/character-personalities-c. Repositorio: C:/Users/user/TabooRealm-Backups/C-Commit-367d42fd-88ca-4c26-ac19-907ccb1d9d0f/Repository. Documentación aprobada e incorporada al árbol de trabajo, sin staging ni commit; los archivos funcionales permanecen intactos.

## Plan operativo vigente — infraestructura principal controlada

La decisión del propietario sustituye la duplicación de bot, Vercel, Turso, R2 y Redis por utilización controlada de la infraestructura principal existente, al no haber usuarios reales según su declaración. No se han verificado por Codex cuentas ni configuraciones externas. La matriz histórica de proyectos separados queda archivada, no es requisito de duplicación actual.

1. Preservar candidato e3a1aa85, original y evidencias; no fusionar ni sobrescribir cambios locales del original.
2. Obtener respaldo consistente/verificable de Turso/R2 y demostrar recuperación. Controlar credenciales sin documentar valores.
3. Cerrar nuevas admisiones y drenar backend/bot/webhooks/workers/crons de forma independiente; perfilesLoRA=false NO equivale a cierre de admisiones. Conservar lectura/replay/reconcile y derechos existentes.
4. Completar D y F: diseño definitivo, aprobación e implementación local de cada bloque, reutilizando lo revisado. No instalar aún las migraciones en Turso. Coordinar después el plan SQL final con las estructuras D/F que se aprueben por separado; no añadirlas automáticamente al consolidado E.
5. Una vez completados D y F, el propietario podrá ejecutar manualmente PREFLIGHT/APPLY/VERIFY de las migraciones con autorización, respaldo y cliente transaccional fiable. El consolidado E017–028 permanece en C:/Users/user/TabooRealm-Backups/E-Consolidated-644ee194-60fb-4399-8279-c5f2d3f496cb, con una sola transacción global. Ante error: parar, no COMMIT, ROLLBACK en la misma conexión. No consta instalación remota.
6. Resolver permisos/configuración/Node 22 y compatibilidad de escritores. GitHub/Vercel pueden desplegar al hacer push: publicación/merge/activación requieren permisos separados. No backend rollback antiguo; contingencia con admisiones cerradas o cliente revertido y backend compatible.
7. Activar gradualmente y ejecutar pruebas reales autorizadas de Telegram, pagos de prueba, multimedia/privacidad R2, recuperación y costesB5, con límites/paradas definidos antes de gastar. LoRA 72 y Elusarca permanecen OFF hasta autorización. Piloto previsto de 8 imágenes: los mismos 4 personajes en niveles 3 y 4, posteriormente los 68 restantes. El ejecutor previo no se adapta ni ejecuta aquí; ejecución y gasto no autorizados. No sustituye E2E económico.

Presupuesto externo actual USD 0. Sin consultas remotas ni cambios de configuración para este documento. [Continuidad](CONTINUITY_HANDOFF.md) y [plan vigente](TABOO_REALM_PLAN_VIGENTE.md) prevalecen.

## Registro histórico del corte BL21/BL22

Se conserva íntegro a continuación el expediente anterior, incluidos sus32archivos/hashes y matriz original. Es evidencia histórica del corte 34659210 y NO el inventario del candidato actual de 658 archivos ni una orden vigente de duplicación o despliegue.

---

## Registro histórico íntegro

# BL21 -> BL22 - Expediente candidato y plan de staging

Estado: propuesta documental; no autoriza operaciones. Fecha del corte: 2026-11-23.
Repositorio: C:/Users/user/Telegram-Bot. Rama: main.
HEAD base: 3465921029c6b23426bdbd5ae0ba7200c5c36288.
BL20 cerrado localmente; BL21 aprobado localmente; BL22-A/B aprobados localmente, 34/34 casos. BL23 pendiente.
Estas aprobaciones no certifican Turso, R2, Telegram, staging ni produccion.

## Inventario candidato y hashes del corte

Conjunto base: 31 archivos, 11 productivos (P), 19 pruebas/helpers (T) y un documento (D).
Son 21 archivos rastreados modificados y diez no rastreados del corte inspeccionado.
Este plan es una alta documental adicional: incluirlo elevaria el candidato a 32 archivos (dos documentos). Ninguno queda incorporado a Git por esta propuesta.
SHA-256 de bytes en disco, sin normalizacion. La tabla congela el estado anterior al parche documental; no es un manifiesto de un release ya construido.

| Clase | Archivo | SHA-256 |
| --- | --- | --- |
| P | app/api/generate-image/route.ts | 15ee5f48fd2a63a42cb3194d31823c984b864278aa647abb783af9ae3a9be106 |
| P | app/api/outfits/equip/route.ts | 0ed6e948f42bff59b9b406f46013397d89e0009598dbf4e8503ecbfc1da192b7 |
| P | lib/gift-events.ts | d8982bc4b47d4bb42c0d81ff868d7dc953bbaee13a62223a1c5cf4a60d7fd1a0 |
| P | lib/gift-photo-adapter.ts | b8ae791d1d0217bbf85888de6ffb7458be5451d0a6d2c5311c5b9df54adb1845 |
| P | lib/gift-photo-operations.ts | b771f09820971f32da9035210f2a63263aeaa9d4375b35933acabf22a564d286 |
| P | lib/image-download.ts | 10a5cab7bc791019c4ed3f89c86692c27a13c1e37dcea6e9782dcc010d58d19d |
| P | lib/image-operation-adapter.ts | 194554a869b387e715d20d9644ab0b40e763ac599cff3a84b2a51f24b6c859e1 |
| P | lib/image-operations.ts | fa55c61fdac4bc86bdbce37652cba235770972c1b4c82e28de9af4ef69ca3dcc |
| P | lib/image-provider-admission.ts | e301d3095e82a00e54a88600d9438efae9fc28f52b752dec8e976e402d53104a |
| P | lib/image-storage.ts | e2bdc082ebd2b4be0e1970c129f4df514661841fbc1252cf06c9c159ef2988cf |
| P | lib/inventory-operations-http.ts | d35d30fa84421d053247b076905f1192b60f92ed016eaff26f4e08b6a8d8b1f8 |
| T | tests/gift-photo-admission-focused.test.cjs | 1975701de751b3e655e263b1ad98adf6a4f5fb52416d0078c82aca62ab38c624 |
| T | tests/gift-photo-durable-focused.test.cjs | 3bd8ea4866d04e7a2a4060e03a0029b4ac10b018815c77a7f93fbeb7091b6b16 |
| T | tests/gift-photo-security-suspension.test.cjs | bf745a72222a2e0911d34186fb3a3317d98206ac13741396dfa3d06ab72278f0 |
| T | tests/helpers/gift-photo-durable-fixture.cjs | bffb09ae9671e789912996f7f15881d3f0d0902d437be3cc5c27c56400206f5d |
| T | tests/helpers/image-operation-adapter-fixture.cjs | 86a4bb118bcaaf0f279d7a365eae5a8e4aa9130e1daba5bb5813076ee0132cde |
| T | tests/helpers/image-operation-fixture.cjs | b6a0dd76143e34def02e5e6bfbfa4e46c8bbfb3da4c418d0a50a5475a90f0dd6 |
| T | tests/helpers/photo-rights-harness.cjs | 340b500909425bee3772a1c0f52eac35a2761f164f65e8261ef328bfc9d20f39 |
| T | tests/image-download-focused.test.cjs | 2d457e55d0e23cc0cfa40e4e9fd2a32b26a12d8455b53b5a1795308e0576dac7 |
| T | tests/image-operation-adapter-focused.test.cjs | a9ed466229356eaa116d4d1e4a76d6649ee8701916f1327e3a24cf4765f29998 |
| T | tests/image-operations-focused.test.cjs | e99e5720aad64789840e59a646933ed7c32a7b0ad959926252392bae3c217d5b |
| T | tests/image-provider-admission-focused.test.cjs | 84664a4f9a6cab6362db17a3b40e76a827b9e41433c4b2e0fb9ced71a6299c11 |
| T | tests/image-provider-flows-focused.test.cjs | 44c497c9320acaf15a0900153e780380aa98f6883d48c5cd9ab0078a43c1b07f |
| T | tests/image-route-operations-focused.test.cjs | 9beb26107258efec59dd51237a8d85710901e8954c456f96b6041a5f0869695e |
| T | tests/image-storage-durable-focused.test.cjs | a83da2fa203f8a206fe513c50eb4fb3aa4308767f87fcbd58b1ea9289dd22423 |
| T | tests/helpers/bl22-scenario-fixture.cjs | 29a629bd08a2b1b324afbefca252b4cbf880562fde6ba176253925a0c004601a |
| T | tests/helpers/bl22-operation-worker.cjs | ee7e9d8c60a664b4d02cf013b524f1d427517d720e44993af9a017f2d653f1f0 |
| T | tests/bl22-payment-delivery-focused.test.cjs | 01e459e72767d952558899a350f16bd22622e62d87def04923427b412415ae20 |
| T | tests/bl22-interruption-rollback-focused.test.cjs | 55dbc1ab16e762f4599aa227d1a1b9d4ca9d8d171484f28c5de89db56c228cdd |
| T | tests/bl22-mixed-version-focused.test.cjs | 707576f5157fa3e47d6ac09fefdeaf84ed168ff14a33e28ddf0b375d26415159 |
| D | docs/bl22-local-validation.md, antes del apendice | 443783cea75296b55dccc350155169c3e12e08e3a9aeedba94335bfabff8f9fd |

Despues de aplicar el parche autorizado, registrar externamente los hashes de ambos documentos y congelar el manifiesto definitivo; este archivo no incorpora su propio hash.
La inspeccion estatica recorrio 61 dependencias productivas sin imports locales ausentes ni dependencias adicionales no rastreadas. No sustituye build, resolucion en Vercel o ejecucion E2E.
Excluir PROJECT_STATE.md, PROJECT_RISKS.md, docs/photo-delivery-hybrid.md y los 96 archivos de recuperacion. Conservarlos sin modificar.
No incorporar por proximidad los restantes untracked: .bak3, SQL consolidados/manuales, parches, temporales, .next, .local-test-tmp, node_modules, .env o respaldos.
No hay cambios de migraciones, paquetes, lockfile ni vercel.json dentro del candidato.

## Matriz de aislamiento: todos los recursos pendientes de evidencia externa

| Recurso | Condicion previa y evidencia exigida |
| --- | --- |
| Bot Telegram | Bot exclusivo de pruebas y usuarios de prueba autorizados; identidad confirmada sin publicar token. Nunca sustituir el webhook del bot productivo. |
| Vercel | Proyecto de pruebas separado; dominio y entorno comprobados; sin variables heredadas de produccion ni despliegue automatico accidental desde main. |
| Turso | Base exclusiva de pruebas, credencial limitada y DDL exportado con permiso; origen/destino identificados antes de cualquier escritura. |
| R2 | Almacenamiento de pruebas aprobado; privacidad efectiva, accesos alternativos y separacion foto/audio demostrados; sin claves con acceso productivo. No crear buckets sin permiso. |
| Redis | Instancia o aislamiento aprobado que impida interferencia productiva; presupuestos distribuidos y recuperacion degradada comprobados. |
| Wallets y pagos | Wallets, red, destinatario, token/master y facturas de prueba compatibles con los verificadores actuales. Sin fallback a pagos reales. |
| Webhooks | URLs y secretos de pruebas propios, autenticacion y repeticion controladas; ninguna notificacion destinada a usuarios reales. |
| Crons y workers | Programacion deshabilitada hasta permiso expreso, o aislamiento demostrado antes de desplegar; inventario de todos los escritores y drenaje coordinado. |

No guardar tokens, .env, URLs firmadas, claves privadas, cuerpos de mensajes ni datos personales en documentos, Git o logs. Registrar solo identificadores tecnicos no secretos y resultados minimizados.
La configuracion no esta acreditada por la existencia de nombres de variables ni por flags declarativos de privacidad.

## Dependencias de esquema, runtime y coexistencia

El candidato no necesita SQL nuevo. El baseline contiene migraciones hasta 028; no se asume que esten instaladas externamente.
Comparar tablas, columnas, FK, indices y triggers reales contra los contratos productivos. Revisar especialmente pagos 017/019/028, chat 018, multimedia 020/021/022, ruleta 023, regalos 007/024 y compatibilidad con triggers 025; inventario y reservas dependen tambien de las migraciones anteriores.
Hay prefijos repetidos 009 y 013: identificar archivos completos y dependencias. Preparar por separado el orden de las migraciones faltantes; no ejecutar a ciegas toda la secuencia ni SQL auxiliares no aprobados.
Las migraciones existentes no tienen garantia general de reejecucion. Cualquier discrepancia o DDL instalado desconocido bloquea la etapa que escriba.
Escritores a revisar: versiones Next.js anteriores/actuales y aliases legacy, bot Python, soporte, crons VIP/proactividad/mantenimiento/comisiones, conciliadores y workers multimedia. Cerrar un gate no los drena a todos.
vercel.json contiene cron VIP 01:00 UTC, proactividad 06:00 UTC, mantenimiento 00:00 UTC y notificaciones de comisiones 03:00 UTC. No modificarlos ni activarlos por este expediente.
package.json permite Node >=20; confirmar y fijar mediante autorizacion el runtime de staging y compatibilidad de Sharp/libSQL. Node 26.13.0 Windows de las pruebas locales y Node 24.22.2 Linux de BL19 no certifican el runtime actual de Vercel.
BL21-A1/A2.1/A2.2/A2.3 y A3 permanecen congelados. Runware usa procedencia del servidor y descarga segura; no habilitar fallback Wiro ni cambiar perfiles/pesos LoRA. gift-photo-generator.ts permanece sin consumidores productivos identificados; revisar antes de cualquier uso futuro.

## Respaldo consistente y recuperacion

1. Con autorizacion independiente, identificar recursos, propietarios, punto de corte y todos los escritores. Cerrar nuevas admisiones y drenar efectos en vuelo, incluidos procesos antiguos; no cancelar una transaccion para fingir seguridad.
2. Obtener mediante un mecanismo remoto aprobado una captura consistente de DB y objetos privados de R2. BL20 solo acredita herramientas y simulaciones locales, no garantiza esa capacidad remota.
3. Verificar integridad SQLite, FK, esquema/indices/triggers, sqlite_sequence incluso superior a MAX(id), saldos, inventario, derechos, recibos economicos, snapshots, intentos, leases/fencing y operaciones pendientes.
4. Relacionar referencias DB con objetos: comprobar existencia, tamano y SHA-256 de bytes copiados y volver a verificarlos antes del manifiesto final. Conservar discrepancias/huerfanos para revision, sin borrar ni regenerar.
5. Sin frontera consistente o cobertura demostrada, marcar incompleto y detener el uso del respaldo como punto de recuperacion. Cifrar datos sensibles y separar custodia de claves; un catalogo cifrado no cifra por si solo DB y multimedia.
6. Ensayar restauracion solo en destinos aislados nuevos y autorizados, sin sobrescribir bases u objetos. Comparar contra el estado mas reciente; rechazar capturas antiguas ante operaciones o secuencias posteriores. Si ese estado no puede establecerse, detenerse.
7. Recuperar mediante identidades, comprobantes y manifests existentes. No repetir pagos, consumos, acreditaciones, regalos ni llamadas al proveedor para reconstruir evidencia faltante. Resultados externos inciertos permanecen para revision.

Rollback de cliente: solo con backend compatible actual y protocolo ensayado. Cierre de admisiones: por modalidad y ruta realmente verificadas, manteniendo lectura/replay/reconciliacion autorizados.
Rollback de backend anterior: NO aprobado. B09 no lo certifica. No retroceder DB, quitar migraciones, invalidar derechos ni volver publico R2 como contingencia.

## Secuencia BL21 -> BL22 y criterios verificables

| Etapa | Evidencia para aprobar |
| --- | --- |
| 1. Release local | Lista exacta y hashes congelados; documentos actualizados; checkout aislado reproducible desde HEAD base mas archivos aprobados, sin secretos ni cambios ajenos. |
| 2. Entorno aislado | Matriz anterior completada, responsables y permisos; cero conexiones o notificaciones productivas posibles con las credenciales de pruebas. |
| 3. Esquema y respaldo | DDL compatible, migraciones faltantes autorizadas y captura coordinada verificada; recuperacion en destino nuevo demostrada antes de cambios destructivos o sustitucion. |
| 4. Build y despliegue | Build del release exacto en runtime acordado, despliegue de pruebas autorizado, crons controlados y sin activar nuevas admisiones por defecto. |
| 5. BL21 externo | Telegram valido/invalido/vencido y propietario ajeno; R2 privado y accesos alternativos denegados; imagen/audio privados, referencias historicas y Runware descargable por contrato autorizado. |
| 6. BL22 economico | Pago soportado de prueba -> credito -> consumo -> entrega; concurrencia, replay y respuesta perdida con un solo movimiento y resultado por identidad. |
| 7. Recuperacion | Timeout, apagado en vuelo y versiones mixtas: conservar debitos, derechos, inventario, snapshots y objetos; sin regeneracion/reembolso especulativo ni segundo credito. |
| 8. Contingencia | Nueva admision efectivamente rechazada en backend actual; cliente compatible recupera pendiente; ninguna afirmacion de rollback seguro del backend antiguo. |

Cubrir Stars, TON/USDT y VIP solo si existe una modalidad de prueba compatible demostrada; un callback sintetico no acredita un pago externo. Si no existe, bloquear esa via y pedir decision expresa.
Reutilizar la matriz A01-A12 (dos A03) y B01-B11; registrar por escenario identidad tecnica, version, configuracion no secreta, resultado durable y contadores. Los 34 casos locales no se presentan como ejecuciones externas.
Para cada fallo conservar la misma identidad; no crear otra operacion por timeout. Revisar fencing y compensacion unica ligada al ciclo VIP original cuando corresponda.
La duracion y limites reales de audio, incluida entrega autenticada de hasta 8 MiB, siguen requiriendo evidencia de infraestructura.

## Presupuesto, rechazo y parada

Presupuesto autorizado actualmente: CERO. Ninguna llamada externa, pago, generacion, backup remoto o despliegue queda autorizada por este documento.
Antes de ejecutar, aprobar por separado importe exacto de facturas, numero maximo de llamadas por proveedor/modalidad, techo monetario basado en tarifas verificadas, usuarios de prueba y responsable de interrupcion. No inventar precios ni asumir gratuidad.
Detener ante recurso productivo detectado, credencial demasiado amplia, DDL incierto, lectura ajena, objeto publico/inconsistente, duplicacion economica, cambio inesperado de saldo/derechos, fencing fallido, resultado externo incierto o limite de gasto alcanzado.
No aumentar timeouts, reintentar efectos externos ni relajar aserciones para conseguir aprobacion. Conservar evidencia minimizada y pedir revision.
Aprobar solo con evidencias por etapa y P0 resueltos; una ruta excluida debe quedar efectivamente deshabilitada y expresamente aceptada, sin declarar cobertura global.

## Riesgos y permisos independientes

Abiertos: DDL real, privacidad/consistencia Turso-R2, autenticacion Telegram externa, Redis, proveedores, pagos de prueba, audio/runtime, escritores antiguos y recuperacion remota. Crash Windows 0xC0000005 NO RESUELTO; no atribuirle solucion por pases locales o Linux historico.
Requieren autorizaciones separadas: aplicar este parche; pruebas/build; staging Git; commit; push; inspeccion externa; recursos/configuracion; backup/drenaje; migraciones; despliegue; webhooks/crons; activacion de cada gate; pagos y consumo externo.
Un push puede disparar despliegue automatico: autorizacion de Git no equivale a autorizacion de Vercel. BL23 queda pendiente.
Siguiente paso: auditoria y aprobacion del parche documental. No ejecutar la secuencia por iniciativa propia.
