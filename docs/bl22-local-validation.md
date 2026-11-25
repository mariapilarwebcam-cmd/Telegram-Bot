# BL22-A - Validacion local de pago a entrega

Estado: implementacion local lista para auditoria; sin staging ni commit. BL22-B no iniciado.
Base Git: main, 3465921029c6b23426bdbd5ae0ba7200c5c36288. Los cambios locales BL21 permanecen congelados.

## Alcance y reproducibilidad

Solo tres archivos nuevos: tests/helpers/bl22-scenario-fixture.cjs, tests/bl22-payment-delivery-focused.test.cjs y este documento.
Cada escenario crea UNA base SQLite en un directorio exclusivo del runner. No se copian saldos entre fixtures.
El esquema base reutiliza outfit-legacy-schema.sql, las definiciones economicas revisadas del fixture de pagos y la tabla de soporte de bl17-reference-schema.sql. Se aplican las migraciones versionadas 001 a 028, incluidos los archivos que comparten prefijo numerico, ordenadas por nombre.
Las tablas auxiliares se definen una sola vez conforme a sus consumidores reales. message_passes usa user_id, expires_at INTEGER y messages_limit/messages_used como exige chat-operations; no se usa la proyeccion de backup BL20 como esquema operativo.
Es un esquema sintetico reproducido localmente, NO un DDL certificado de Turso. Una incompatibilidad de esquema produce BL22_SCHEMA_BLOCKED y fallo del escenario; nunca se repara produccion para acomodar el test.
Usuarios iniciales con saldos cero, onboarding valido, sin hook y sin recursos concedidos economicamente. La fila sintetica previa de image_generations representa el beneficio inicial ya utilizado; no concede derechos ni acredita nada. Catalogo de outfits sintetico; no representa inventario adquirido.

## Contratos reales y frontera simulada

Stars usa resolveStarPurchase y createStarsInvoice reales, hechos pendientes sinteticos y POST /api/bot/gem-payments real. Nunca se insertan acreditaciones, asientos o suscripciones para simular un pago aplicado.
TON gemas usa la emision real de factura, verificadores reales contra respuestas TON sinteticas y checkCryptoPurchase/applyGemPurchaseAtomic reales.
VIP Stars usa factura y recibo pendiente sinteticos y applyVipPayment real. VIP TON usa createVipTonIntent -> confirmVipTonIntent -> confirmVipCrypto -> verificador -> applyVipPayment. Dias, Stars y unidades USDT proceden de VIP_PLANS y usdtToUnits reales.
Consumo y publicacion: chat-operations, image-operation-adapter, audio-operation-adapter, gacha-operations/gacha-rewards, gift-events/gift-photo-adapter, unlockOffer y gem-exchange-operations reales.
R2 es un Map privado por escenario, proveedores Runware/frase/TTS son simulados y Sharp procesa imagenes sinteticas locales. El transporte Runware seguro se sustituye explicitamente en esta suite: DNS/TLS se validaron en A3, no se certifican otra vez aqui.
Autenticacion y limitador son fronteras simuladas; BL12 no se certifica mediante estas pruebas. Se verifica propiedad real en SQL y contratos de acceso. No se cargan archivos .env, credenciales, SDK remotos ni endpoints reales.
Los gates true existen SOLO en objetos env aislados del VM. No cambian process.env del proyecto ni configuracion efectiva.
La cola FIFO del adaptador SQLite evita esperas sincronas que bloquean el mismo event loop. Demuestra concurrencia logica sobre SQL/transacciones reales, NO concurrencia entre procesos o instancias remotas. Esa certificacion queda pendiente de BL22-B/ensayos externos.

## Ejecucion final

Runtime comprobado: Node v26.13.0, Windows x64. No es evidencia del runtime de Vercel.
Comando: node scripts/run-focused-tests.cjs tests/bl22-payment-delivery-focused.test.cjs
Resultado final: 13/13, salida 0, cero fallos/cancelaciones/omisiones, 32015.8267 ms.

| Escenario | Resultado | Duracion ms |
| --- | --- | --- |
| A01 Stars hibrido (gemas + mensajes) -> chat -> replay | PASA | 2342.9405 |
| A02 TON/USDT -> imagen durable Runware -> replay | PASA | 2860.4858 |
| A03 Stars VIP -> cuota audio -> replay | PASA | 2536.4994 |
| A03 TON VIP -> cuota audio -> replay | PASA | 2229.9939 |
| A04 pago concurrente -> conversion concurrente -> chat unico | PASA | 2276.7411 |
| A05 commit de credito aplicado con acuse perdido -> recuperacion -> consumo | PASA | 1991.6591 |
| A06 factura pendiente no permite proveedor; estado durable pendiente/pagado | PASA | 1995.6184 |
| A07 compra -> giro pagado -> dos audios -> consumo unico/replay | PASA | 2461.3042 |
| A08 compra -> giro pagado -> outfit permanente -> foto privada/replay | PASA | 2239.1605 |
| A09 compra -> oferta bloqueada -> derecho adquirido conservado tras vencer | PASA | 2939.7241 |
| A10 compra -> conversion 2 gemas/3 mensajes -> chat y respuesta perdida | PASA | 2065.678 |
| A11 conflictos de intencion: conversion/chat/ruleta/imagen | PASA | 2519.5697 |
| A12 aislamiento: fotografia/audio/conversion; regalo ajeno en A08 | PASA | 2959.8136 |

A07/A08 comprueban purchased_gems - 50, historial cost_gems=50 y asiento -50 unico. El premio se elige con RNG controlado sin modificar algoritmo, probabilidades ni precios.
A09 verifica unlockOffer real, evento acquisition_confirmed, derecho propio/ajeno y ausencia de nuevo cobro/evento al recuperar una oferta ya adquirida y vencida.
A05 demuestra que la inyeccion de acuse perdido realmente se consumio, que el primer resultado fue 503 apply_failed y que el mismo comprobante se recupera sin segundo credito.
A06 prueba starsCreditStatus real; no ejecuta callbacks visuales del SDK ni precheckout Telegram, cuya integracion externa sigue pendiente.
Todos los escenarios comprueban integrity_check, foreign_key_check y ausencia de llamadas por los transportes externos prohibidos. Ningun escenario bloqueado en la ejecucion final.

## Regresiones focalizadas ejecutadas

Cada comando: node scripts/run-focused-tests.cjs <archivo>. Una suite por invocacion; no bateria general.

| Archivo | Aprobadas | Duracion runner Node ms | Salida |
| --- | --- | --- | --- |
| tests/gem-purchase-atomic-sqlite.test.cjs | 29/29 | 10581.4157 | 0 |
| tests/chat-operations-focused.test.cjs | 32/32 | 24239.369 | 0 |
| tests/multimedia-compatibility-focused.test.cjs | 30/30 | 11666.4961 | 0 |
| tests/gacha-operations-focused.test.cjs | 35/35 | 13787.6337 | 0 |

Total final, sin sumar repeticiones: 139/139 en cinco suites. Cero fallos, cancelaciones u omisiones.
Sintaxis: node --check de los dos archivos CJS, correcta.
TypeScript no repetido: no se modifico ningun archivo TS ni dependencia; los modulos productivos se transpilan en el harness. Esto no se presenta como una nueva ejecucion tsc.
git diff --check: salida 0. Las tres altas no tienen espacios finales ni lineas vacias adicionales al EOF.
Verificacion de preservacion: 59 archivos existentes sin diferencias de hash; 96 archivos de recuperacion conservan su hash agregado; inventario no rastreado previo sin cambios. Staging vacio.

## Incidencias durante desarrollo del harness

Primer pase 3/13: TextDecoder no estaba expuesto en el VM y el lector JSON real rechazaba las peticiones Stars. Se agrego el global al fixture; no se sustituyo el lector productivo.
Segundo pase 12/13: SQLITE_BUSY en beginChatProvider bajo peticiones solapadas, causado por espera sincrona en el event loop del adaptador del test. Se encolaron sus accesos; sin retries SQL, cambios del SDK o relajacion de aserciones. Pase posterior 13/13.
Despues de la revision se reforzaron debitos de ruleta, precios VIP derivados de catalogo, conflictos y propiedad. El pase FINAL arriba incluye esos cambios.
No se declara resuelto el crash Windows historico 0xC0000005 por estas ejecuciones focalizadas.

## Hashes del codigo validado (bytes sin normalizar)

- tests/helpers/bl22-scenario-fixture.cjs: c87b5820573d6f43394c60df4b691fc614e47fef6f033f3b82f1e495961ec9f8
- tests/bl22-payment-delivery-focused.test.cjs: 01e459e72767d952558899a350f16bd22622e62d87def04923427b412415ae20
El SHA-256 de este documento se entrega fuera del propio documento para evitar una referencia autorreferente.

## Limites y siguientes pasos

No son E2E desplegados ni evidencia de privacidad R2 real, finalidad TON, autenticidad Telegram, disponibilidad Redis, runtime Vercel o transporte audio 8 MiB real.
No hay restauraciones, apagado fisico, versiones mixtas ni rollback implementados en BL22-A; corresponden a BL22-B y autorizaciones independientes.
No se ejecutan produccion, servicios externos, migraciones reales ni activaciones. Sin cambios a procesadores, contratos comerciales, derechos historicos, BL21-A3 o documentos protegidos.
Siguiente paso: auditoria del diff y autorizacion independiente antes de cualquier staging/commit o BL22-B.

## Apendice - Cierre local BL22-A/B y preparacion de staging (2026-11-23)

Este apendice actualiza el estado vigente sin sustituir la evidencia historica anterior.
Las menciones anteriores a "BL22-B no iniciado", siguiente auditoria y hash c87b... pertenecen al corte BL22-A.

BL22-A y BL22-B estan aprobados y congelados localmente: 34/34 casos distintos, sin fallos, cancelaciones ni omisiones en las ejecuciones finales comunicadas y aprobadas. Son 13 casos A (incluidas las dos variantes A03) y 21 casos B. Los 139/139 originales incluyen regresiones focalizadas y no se suman a 34 como nuevos escenarios.
La actualizacion documental no ejecuta pruebas ni certifica independientemente servicios externos.

| Ejecucion final aprobada | Resultado | Duracion runner ms |
| --- | --- | --- |
| BL22-A, pago a entrega | 13/13 | 241229.8567 |
| BL22-B, interrupciones y rollback limitado | 17/17 | 1007494.8275 |
| BL22-B, versiones mixtas | 4/4 | 263867.6854 |

BL22-B usa procesos hijos reales, conexiones SQLite independientes, checkpoints IPC y servicios simulados propiedad del proceso padre. Se comprueban fencing, interrupciones, recuperacion sin duplicacion y rechazo de capturas antiguas.
B05 incluye corrupcion de tamano y SHA-256: respuesta 409 operation_in_progress, refunded=false, sin publicacion, regeneracion ni compensacion especulativa.
B07 acredita cierre de las admisiones de imagen BL07 ensayadas, no cierre global de rutas legacy, S32, audio, regalos o pagos.
B10 utiliza cliente anterior real y backend actual, con nueva admision rechazada y recuperacion por reconcile de la operacion pendiente. El backend anterior queda excluido de la contingencia.
El commit 3465921029c6b23426bdbd5ae0ba7200c5c36288 se usa como version anterior en B09; NO esta aprobado como rollback seguro del backend.

### Seis hashes del corte congelado anterior a este apendice

SHA-256 de bytes originales, sin normalizar CRLF/LF. El fixture compartido tiene la ampliacion BL22-B aprobada; no se sustituye ni elimina su hash historico BL22-A.

| Archivo | SHA-256 |
| --- | --- |
| tests/helpers/bl22-scenario-fixture.cjs | 29a629bd08a2b1b324afbefca252b4cbf880562fde6ba176253925a0c004601a |
| tests/bl22-payment-delivery-focused.test.cjs | 01e459e72767d952558899a350f16bd22622e62d87def04923427b412415ae20 |
| tests/helpers/bl22-operation-worker.cjs | ee7e9d8c60a664b4d02cf013b524f1d427517d720e44993af9a017f2d653f1f0 |
| tests/bl22-interruption-rollback-focused.test.cjs | 55dbc1ab16e762f4599aa227d1a1b9d4ca9d8d171484f28c5de89db56c228cdd |
| tests/bl22-mixed-version-focused.test.cjs | 707576f5157fa3e47d6ac09fefdeaf84ed168ff14a33e28ddf0b375d26415159 |
| docs/bl22-local-validation.md, antes del apendice | 443783cea75296b55dccc350155169c3e12e08e3a9aeedba94335bfabff8f9fd |

El ultimo hash identifica exclusivamente las 89 lineas historicas previas. El hash del documento ampliado debe entregarse fuera de este documento despues de aplicar y verificar el parche autorizado; no se inventa un hash autorreferente.

### Limites vigentes y siguiente paso

Turso, R2, Telegram, el entorno de staging y produccion siguen sin certificacion externa de este release. SQLite sintetico, autenticacion/limites simulados y contadores de proveedores no acreditan pagos E2E, privacidad efectiva de buckets ni recuperacion remota.
El crash historico Windows 0xC0000005 sigue NO RESUELTO. Los pases locales no prueban su causa ni solucion. Tampoco acreditan el runtime efectivo ni el build del release actual en Vercel.
La contingencia permitida por la evidencia local es cerrar las admisiones ensayadas o revertir el cliente manteniendo el backend compatible actual. No restaurar DB antigua sobre operaciones posteriores, borrar derechos o repetir efectos externos inciertos.
Preparar y auditar el expediente descrito en docs/bl21-bl22-staging-plan.md. Cualquier prueba nueva, staging Git, commit, push, despliegue, cambio de configuracion, migracion o gasto requiere autorizacion independiente. BL23 permanece pendiente.
