# Taboo Realm — Estado y continuidad

Actualización: 2026-11-13. Responsable de esta consolidación: Codex.
Ámbito vigente: C:/Users/user/Telegram-Bot, rama main.
Esta actualización es exclusivamente documental: no autoriza iniciar otra fase, ejecutar pruebas, migraciones, commits ni despliegues.

## 1. Estado oficial

**S32-01 a S32-06: CIERRE TÉCNICO LOCAL APROBADO por el propietario.**
La corrección de compatibilidad entre versiones también está aprobada e integrada.

Commit S32 integrado: **91e7ca2506947e16414918d93cd4cf504ea92507**.
Mensaje: fix: complete S32 image operation safety and reconciliation.
Su padre es 4d70649b66b330fb4d3906b3a1938fd2e1fe51c6. main del original avanzó directamente desde esa base, sin conflictos ni commit de merge, conservando exactamente los 15 archivos aprobados. S32-01 ya formaba parte de la base mediante 7bb616fa3ce90bb6730173fb0c55db37dd3b2de2; no se volvió a aplicar.

Se contrastaron Git, el diff del commit y las funciones actuales de imágenes, reconciliación, inventario y audio. El cierre no depende solo de los informes de otros agentes. Esta fase documental no vuelve a ejecutar las validaciones anteriores.

**Validado localmente no significa desplegado ni certificado en producción.** No hubo push, despliegue, migración remota ni acceso a Turso. No se verificaron configuración, activación de inventario ni esquemas reales en producción.

## 2. Resultado de S32

| ID | Corrección integrada | Evidencia de implementación | Estado |
| --- | --- | --- | --- |
| S32-01 | La excepción posterior al consumo confirmado alcanza la recuperación exterior; resolución compartida/idempotente y devolución con la clave original, sin devolución ciega tras un intento externo. | app/api/generate-image/route.ts: recoverConsumedPhotoToken y catch exterior; commit 7bb616f y pruebas de regresión | CERRADO LOCAL |
| S32-02 | Un DELETE fallido de image_generations no interrumpe ni revierte la resolución económica. La limpieza de cuota del flujo persistido es posterior a la resolución confirmada. | Ruta de imágenes y lib/inventory-operations-http.ts: releaseFailedTokenImageQuota | CERRADO LOCAL |
| S32-03 | La reserva omite claves NULL, vacías o de espacios según trim de 008, sin modificarlas. Stock exclusivamente inválido bloquea la solicitud; inventario vacío conserva el fallback. Las claves válidas se reservan/reembolsan exactamente. | lib/inventory-operations.ts: consumeForOperation; prepareTokenImageOperation | CERRADO LOCAL |
| S32-04 | La huella identifica la intención explícita y el contexto utilizado. El replay ocurre antes de recalcular nivel/outfit; reutilizar el ID para otro contexto/intención produce conflicto. | intentFingerprint en la ruta y lookupTokenImageOperation | CERRADO LOCAL |
| S32-05 | request_id pendiente por usuario/personaje, persistencia de sesión, bloqueo de duplicados simultáneos, reconciliación antes de repetir y deduplicación por message_id. | lib/image-request-client.ts y app/chat/[id]/page.tsx | CERRADO LOCAL PARA IMÁGENES |
| S32-06 | Recuperación bajo demanda de operaciones antiguas sin evidencia externa, con transacción y protección frente a inicio tardío del proveedor o admisión tardía de cuota. Solo se libera cuota atribuible a una operación reembolsada. | recoverStaleTokenImageOperation y releaseFailedTokenImageQuota; SQL condicional de admisión | CERRADO LOCAL EN EL ALCANCE SEGURO APROBADO |

La huella v2 incluye character_id, descripción normalizada como el prompt, flags explícitos y las últimas cuatro cadenas de contexto no vacías, en su orden. No incluye selección derivada mutable. No se reescriben huellas históricas ni se promete poder verificar con v2 una identidad antigua incompleta.

La recuperación utiliza el umbral existente de 900 segundos y respeta los claims activos. Ese umbral no expira derechos económicos. Proveedor iniciado, referencias o evidencias de generación/publicación implican conservación para revisión, sin devolución ni liberación automática de cuota. Un fallo de limpieza no deshace un reembolso confirmado.

## 3. Compatibilidad de consulta y reversión

El único endpoint usado por el cliente para reconciliar imágenes es **POST /api/image-operations/reconcile**:

- Valida directamente la firma Telegram y está cubierto por el middleware privado existente.
- Usa exclusivamente la identidad firmada, el request_id y el personaje; comprueba la propiedad de la operación.
- No crea operaciones ni inicia proveedor ni consume gemas, cuota VIP o tokens. Puede ejecutar la recuperación segura ya aprobada para una operación existente.
- Devuelve respuestas no-store y no expone detalles internos de errores.
- El cliente no envía acciones de reconciliación a generación ni sigue redirecciones. Un 404, error de red/autenticación o respuesta ambigua conserva la solicitud pendiente y no causa un POST económico nuevo.
- /api/generate-image rechaza el action antiguo reconcile_operation con 410 antes de efectos económicos.

La mezcla de cliente nuevo con servidor base antiguo se reprodujo con un arnés aislado: el protocolo antiguo podía iniciar otra foto. El endpoint separado y las pruebas de reversión corrigen ese riesgo para el cliente actualizado. JavaScript intermedio ya servido con el protocolo inseguro no puede corregirse retroactivamente; no debe promoverse esa versión.

No se ha extendido la idempotencia del servidor a todos los consumos de gemas, VIP o pases legacy. La ausencia de registro devuelve operation_unknown; no prueba ausencia de consumo. sessionStorage tampoco garantiza continuidad tras su borrado o fuera de esa sesión.

## 4. Validaciones y procedencia

Resultados EJECUTADOS y observados durante los bloques autorizados anteriores, no reejecutados en esta consolidación:

| Entorno y momento | Validación | Resultado y límite |
| --- | --- | --- |
| Original main, después de integrar 91e7ca2 | node node_modules/typescript/bin/tsc --noEmit --incremental false | Exit 0; TypeScript instalado 5.9.3 |
| Original main, después de integrar 91e7ca2 | Cinco archivos enfocados de cliente, endpoint, ruta, helpers HTTP y autenticación | 112/112, 0 omitidos, exit 0 |
| Original main, después de integrar 91e7ca2 | Caso real sharp de JPEG, PNG y WebP | 1/1, 0 omitidos, exit 0; dependencias propias del original |
| Clon independiente, antes de la corrección posterior de compatibilidad | Batería ampliada de diez archivos tras reparar sharp | 339/339, 0 omitidos, exit 0; resultado histórico, no una ejecución de esa matriz exacta sobre el commit final |
| Clon independiente, tras corregir compatibilidad | TypeScript y la matriz enfocada actualizada | Exit 0 y 112/112, exit 0 |
| Original, integración y revisión final | git diff --check; índice y archivos versionados | Exit 0; sin cambios versionados pendientes al terminar la integración |

Matriz de 112: tests/image-request-client-focused.test.cjs, tests/image-reconciliation-endpoint-focused.test.cjs, tests/image-route-operations-focused.test.cjs, tests/inventory-operations-http-focused.test.cjs y tests/telegram-auth.test.cjs.

La batería histórica de 339 añadió inventario/capacidad/consumo, proveedores de imagen, perfiles, consumo atómico de foto y suspensión de fotos de regalo a su matriz de aquel momento. Se distingue de la matriz posterior con el nuevo endpoint: no sumar sus recuentos ni afirmar que se ejecutaron todas las suites del repositorio.

Los arneses ejercen POST reales transpilados, firmas Telegram sintéticas, SQLite real y algunas carreras entre conexiones; proveedores y servicios permanecen simulados. No equivalen a un despliegue HTTP completo, prueba desde Telegram ni validación de proveedores remotos. En esta fase solo se revisaron los registros de ejecución ya observados en la sesión y la documentación integrada; no se accedió de nuevo al clon ni a sus logs.

Sharp 0.32.6 se preparó en el clon con los archivos oficiales ya descargados, sin recompilar ni cambiar manifiestos. Se verificaron SHA-512 de libvips, integridad del archivo y PE Windows x64, coincidencia del addon extraído y carga nativa. El hash de sharp se contrastó con la descarga registrada, no con un digest independiente publicado. El original utilizó su instalación existente, sin copiar DLL, node_modules ni caché del clon.

## 5. Integración y preservación

La transferencia se hizo por Git local y avance rápido; no se copiaron archivos ni dependencias manualmente. Se conservaron los 370 archivos sin seguimiento preexistentes, con sus hashes comprobados antes y después de la integración. Incluyen .next/, next-env.d.ts, vip-validation.tmp y los dos respaldos .bak3. Deben seguir intactos y excluidos de cualquier commit documental.

Los manifiestos conservan sus SHA-256:
- package.json: 16793B1A597EC89FB4FADDEFA1C2F0A1CC1C0789149E15AF9EBC766A73F766E5.
- package-lock.json: 2B94D006444EC8309AFEFBDE0C8FA8D2BAB1600BD87D94A261078A231E166BD1.

No se alteraron dependencias, variables persistentes, credenciales ni configuración Git. La reparación nativa no forma parte de los 15 archivos versionados. El contenido histórico previo permanece recuperable en Git; esta consolidación sustituye los sucesivos encabezados contradictorios de preparación/cierre provisional. Sus cambios documentales quedan sin commit hasta autorización.

## 6. Funcionalidades y trabajo restante

| Área | Estado acreditado | Pendiente |
| --- | --- | --- |
| Seguridad de operaciones de imagen S32 | Implementada, probada localmente e integrada en main | Verificación operativa/producción, reconciliación de casos residuales |
| Audio | El endpoint existente genera frase y voz y devuelve base64; hay consumo y devolución legacy | Integrarlo con operaciones persistidas: Fase 3.3 |
| Helpers de audio persistido | El núcleo admite kind=audio y existe publishAudioOperation/replay | Conectarlos al endpoint, almacenamiento y cliente; no están integrados por existir los helpers |
| Cliente de imágenes | ID estable, consulta segura y deduplicación completados en S32 | No supone idempotencia económica global ni cierre de todo el cliente multimedia |
| Chat, pagos, VIP, ruleta, regalos/outfits y desbloqueos | Funcionalidades existentes | Riesgos CHAT/ECO/APP/INV y verificaciones externas del registro central |
| Identidades LoRA | Integración técnica parcial existente | MVP exige 72 personajes con 72 LoRAs entrenados, validados e integrados; cantidades realmente terminadas NO VERIFICADAS |
| Producción/MVP | No acreditados por este cierre | Esquemas/activación, artefacto nativo, proveedores, CI, E2E, operación y aprobación de despliegue |

No se han cerrado los demás riesgos por cerrar S32. Ver PROJECT_RISKS.md para detalle, incluyendo dependencias 007/008/009 y sharp/tracing.

## 7. Próxima fase recomendada: 3.3 — Audio persistido

**Pendiente de autorización; no iniciada.** Se recomienda porque la ruta actual app/api/generate-audio/route.ts sigue separando consumo, dos llamadas de IA, asiento y devolución, sin request_id ni resultado persistido, mientras el núcleo ya admite audio y publicación de audio. No debe reconstruirse el audio desde cero.

Objetivo: hacer identificables, recuperables y reproducibles las operaciones de audio autorizadas, conservando las prioridades y precios existentes y evitando dobles consumos o reembolsos ante desenlaces externos inciertos.

Orden recomendado:
1. Definir contrato y pruebas: intención/contexto, request_id, autenticación/propiedad, resultado persistido y compatibilidad del cliente. Acordar explícitamente qué cubre la primera entrega; se recomienda estudiar primero audio_token sin extender silenciosamente gemas/VIP.
2. Resolver antes de implementar las decisiones que afecten reglas: claves legacy inválidas de audio y fallback; qué intento se registra entre generación de frase y TTS; devolución ante resultados inciertos; almacenamiento/acceso del audio y compatibilidad de base64 con un resultado/replay por URL.
3. Contrastar 007/008/009 y los helpers existentes en fixtures aisladas. No afirmar todavía que no hará falta otra migración ni ejecutarla; cualquier necesidad de DDL, política o credenciales requiere autorización.
4. Implementar el bloque de consumo/reserva/inicio persistido, cercando carreras y reintentos. No mantener una transacción durante el proveedor.
5. Integrar almacenamiento durable, publicación y replay; añadir reconciliación autenticada separada de generación, sin nueva invocación o consumo ante incertidumbre.
6. Adaptar el cliente y verificar doble clic, recarga, pérdidas de respuesta, cambios de contexto y mezcla de versiones. Ampliar pruebas de fallos SQL, almacenamiento y concurrencia; después revisión y cierre local.

Riesgos principales: APP-03/APP-04 y MED-03; dos proveedores y resultados inciertos; claves inválidas; persistencia y acceso a audios; ampliación indebida de cobertura económica. La ejecución exige un bloque de trabajo posterior aprobado, no se deriva de esta recomendación.

Fase 3.4 queda **parcialmente completada para imágenes por S32-05**; audio y demás flujos que se autoricen siguen pendientes. Fase 3.5 de pruebas integrales/E2E del conjunto permanece pendiente: las pruebas locales realizadas no la cierran. Los riesgos altos de chat/pagos deben priorizarse con autorización propia antes de cualquier lanzamiento.

## 8. Fuentes y permisos

Estado/validaciones: este documento. Riesgos: PROJECT_RISKS.md. Arquitectura efectiva: PROJECT_ARCHITECTURE.md. Seguimiento de hitos: TABOO_REALM_CONTROL_MVP.md. Procedencia de auditoría histórica: TABOO_REALM_BLOQUES_7_8_9_INFORME.md.

Se preserva AGENTS.md como instrucciones permanentes; su sección de estado congelado corresponde al arranque histórico de la auditoría. La instrucción actual del propietario y este cierre aprobado determinan el estado vigente; no reabrir S32 ni repetir auditorías por esa referencia histórica. README y el documento de pagos VIP no son el registro de cierre de S32 y no se modifican en este bloque.

Próximo paso: presentar/autorizar Fase 3.3. Hasta entonces, detenerse. No crear commits ni ejecutar otra fase, despliegue, migración o servicio externo.
