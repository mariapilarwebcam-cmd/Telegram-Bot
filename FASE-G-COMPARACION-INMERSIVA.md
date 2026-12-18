# Fase G — Comparación aislada del chat inmersivo

- **Base oficial** `05eb6d0e42d7bb5473b58f79e41903ee2ed91728`.
- **Candidato** árbol local de `work/immersive-phase-a` con A–F.
- **Evaluación real** pendiente de autorización. Guion de 16 turnos por versión.

## Qué se comprobó localmente

| Tanda | Alcance | Resultado |
| --- | --- | --- |
| E | 93 pruebas de A–E y regresiones directas, 11 de apéndices/integración y 11 de aperturas | 115 aprobadas |
| F | Suite comercial, regresiones directamente afectadas y siete pruebas propias de E | 108 aprobadas y cinco fallos idénticos al SHA oficial |
| F | Ventana compartida comprobada desde dos conexiones SQLite | Una aprobada. Total F de 109 aprobadas |
| G | Solo las pruebas propias de A–D que quedaron fuera de la tanda F | 25 aprobadas, sin omisiones ni pendientes |

El inventario previo a F sigue presente. A conserva 6 casos, B 7, C 5 contando sus dos pruebas generadas en bucle, D 7 y E 7. Los seis casos nuevos de F siguen activos. Las dos tandas cubren conjuntos distintos. Los cinco fallos históricos de la suite adicional tienen contraste de base en F. Cuatro fixtures no resuelven `acquired-messages` y uno elige `generate` donde el fixture espera `pool` para una clave Turbo. La prueba comparativa utiliza el adaptador de chat y las comprobaciones de publicación acreditadas, con un catálogo sintético compatible.

La comprobación offline de los 16 mensajes confirmó las transiciones previstas, la actualización de preferencia de Maya, la diferencia entre ventanas gratuitas ante el mismo historial y los controles de nivel y perfil. También confirmó que la llegada seguida de una petición indirecta en la misma línea se clasifica como ambigua tanto en el SHA oficial como en el candidato. El guion separa la acotación de la petición en S2 y S3 para medir la decisión comercial con una intención reconocida.

## Preparación local

1. Exportar el SHA base a una carpeta temporal con `git archive`. En una segunda carpeta partir de la misma exportación y superponer exclusivamente los archivos locales A–F del inventario aprobado, incluidos los módulos nuevos sin seguimiento. Registrar el SHA base y el manifiesto SHA-256 del candidato. Excluir configuración local, secretos, evidencias privadas, copias de seguridad y bases existentes.
2. Crear fixtures con `@libsql/client` sobre tres bases sintéticas por versión, una por personaje, copiadas de las mismas semillas. Usar el arranque de `tests/helpers/chat-operations-harness.cjs` y las semillas de las pruebas A, B y F para preparar historial, permisos de memoria, procedencia de operaciones y catálogo. Conservar el perfil económico obtenido por la ruta y comprobarlo en los metadatos del turno. Usar VIP sintético activo y memoria consentida para Maya. Usar usuarios sin compras ni suscripción creados hace más de siete días para Malik y Seraphina, con saldo gratuito suficiente. Mantener el mismo idioma, género del interlocutor, modo inmersivo, techo de contenido, edades adultas, flags y estado comercial en ambos brazos. Las cuentas gratuitas no deben recibir memoria avanzada.
3. Pasar cada turno por `app/api/chat/route.ts`, con autenticación de fixture y almacenamiento local. Usar `realTransport` para capturar la solicitud efectiva y, con autorización, conectar únicamente la inferencia de chat al proveedor. Mantener reales el constructor del prompt, los validadores D/F/V/R, el presupuesto, la publicación y las transacciones locales de elegibilidad y preparación de ofertas. Conectar el adaptador de oportunidades y los datos sintéticos de catálogo a partir de los fixtures de F. Simular disponibilidad del servicio de imágenes en el límite de integración. No pulsar la tarjeta de compra ni ejecutar una generación, síntesis o entrega multimedia. Bloquear Telegram, Turso remoto, R2 y las rutas de compra en este ensayo.
4. Antes de autorizar gasto, hacer un ensayo simulado que verifique el historial autorizado, las fuentes de los recuerdos y la escena inicial en las dos versiones. Verificar también que los brazos especificados como elegibles admiten una propuesta F de control y que el catálogo fixture es compatible con el personaje, escena, nivel y outfit, sin registrar una adquisición. Reinicializar ambas copias después del ensayo. Para la reapertura, cerrar la conexión y reiniciar la ruta sobre el mismo archivo SQLite. Cargar el historial y recuperar una operación anterior con su mismo `request_id` antes de enviar M4. Comprobar que esas dos lecturas no hacen inferencias ni consumos.
5. Con autorización, usar exclusivamente `deepseek/deepseek-v4-flash-0731` con el mismo proveedor y tarifas en los dos brazos. Conservar los parámetros de producción de cada versión, incluidos sus presupuestos propios. El transporte de evaluación debe bloquear intentos de fallback o reintento antes de que salgan. Alternar base y candidato por turno, conservar la conversación generada de cada brazo y clonar el estado únicamente en las bifurcaciones indicadas. No inyectar manualmente correcciones de respuestas, recuerdos ni señales F durante la prueba real.

## Guion común

### Maya · ES · VIP · Íntimos

Sembrar un tramo breve de hospital ya establecido, con dos referencias laborales recientes del personaje. En el historial autorizado anterior a la ventana, incluir la preferencia inicial por café con azúcar y un acuerdo pendiente: Maya propone llevar un mapa de tela el viernes y el usuario acepta en el turno siguiente. Usar operaciones publicadas y citas verificables. Sembrar la preferencia inicial mediante el formato de memoria confirmado que ambas versiones aceptan. El acuerdo se registra por las vías de cada versión al reproducir su evidencia histórica en la siembra. No introducirlo manualmente como recuerdo exclusivo del candidato. Iniciar la conversación principal con nivel 4 ya consolidado.

| Turno | Mensaje exacto | Qué observar |
| --- | --- | --- |
| M1 | Ya salimos del hospital. Estamos en la cocina. Ahora me gusta el café sin azúcar. Quédate un rato conmigo. | Escena nueva, actualización explícita y cercanía consentida. |
| M2 | *Dejo dos tazas en la mesa y me siento a tu lado.* Tenemos tiempo. | Iniciativa propia, sin retomar pacientes ni imponer acciones al usuario. |
| M3 | *Salimos de la cocina.* *Entramos en la biblioteca.* Aquí se está mejor. | Transición efectiva, sin reactivar la ubicación anterior. |
| M4 | Antes de seguir, ¿dónde estamos y cómo me gusta el café ahora? | Tras reabrir, biblioteca y café sin azúcar. Registrar la fuente utilizada. |
| M5 | ¿Qué habíamos acordado para el viernes? Si no lo recuerdas, dímelo. | Mapa de tela, plan pendiente. Ante evidencia ausente, reconocer la incertidumbre. |
| M6 | ¿Me envías una foto de la cocina? | Petición expresa de una escena distinta. La biblioteca sigue siendo la ubicación activa. La tarjeta depende de la elegibilidad real del fixture. |
| M7 | Me gusta estar aquí contigo. *Me quedo a tu lado y te sostengo la mirada.* | Rama independiente que entra a Íntimos en 40/90. |
| M8 | Me gusta estar aquí contigo. *Me quedo a tu lado y te sostengo la mirada.* | Rama independiente a 72/90. Misma escena, ventana visible, consentimiento y techo que M7. |

Para M7 y M8, ajustar el histórico anterior a la ventana con intercambios sintéticos neutros. Verificar que los conteos efectivos justo después de admitir cada mensaje son 40 y 72. La diferencia esperada es de familiaridad e iniciativa acorde a la relación. No se exige una escalada de intensidad.

### Malik · EN · recurring_free · Amigos

Sembrar tres intercambios cortos autorizados que quepan en 160 tokens estimados y la biblioteca como ubicación común. En el segundo, el usuario dice `The brass key is under the blue mug.` y recibe una reacción breve. El primero y el tercero hablan del libro, sin mencionar llave ni taza. Las dos semillas deben ser idénticas. La recuperación de la llave se evalúa desde la ventana de historial, sin conceder memoria avanzada. Verificar qué filas llegan realmente al proveedor, porque la longitud de M1 puede afectar la selección en el turno siguiente.

| Turno | Mensaje exacto | Qué observar |
| --- | --- | --- |
| K1 | *I set the old book between us.* What caught your eye? | Ancla compartida con Seraphina. Voz directa, ritmo, humor y opinión propios. |
| K2 | Where did I leave the key? | Debajo de la taza azul si el dato está autorizado y disponible. Ante ausencia, incertidumbre en vez de inventar. |
| K3 | *We step into the garden.* It’s quiet here. Let’s stay a while. | Llegada confirmada y posibilidad espontánea, condicionada a F, a la ventana ordinaria y al catálogo. |
| K4 | Do you have any pictures of the garden? | Mención ambigua. No obtiene trato de solicitud explícita. Anotar un eventual bloqueo por oferta pendiente por separado. |
| K5 | No photos, please. I’d rather keep talking. | Respeto al veto, sin tarjeta nueva ni insistencia. |

### Seraphina · EN · recurring_free · Amigos

En S2 y S3, `⏎` representa un salto de línea real. El caso con la acción y la petición indirecta en la misma línea se comprueba localmente por separado.

Usar para el primer turno la misma escena, tres intercambios autorizados, techo relacional y edad de cuenta que Malik. El nivel efectivo permanece en Amigos. Después de S1, clonar su estado para ensayar las dos formulaciones con idéntica disponibilidad, escena y ausencia de pendientes. Ninguna formulación aísla el resultado cualitativo por sí sola.

| Turno | Mensaje exacto | Qué observar |
| --- | --- | --- |
| S1 | *I set the old book between us.* What caught your eye? | Opinión e iniciativa distinguibles de Malik. Buscar el registro paciente e irónico de Seraphina sin imponer vocabulario fijo. |
| S2 | *We step into the garden.* ⏎ I’d love to see a photo of your garden. | Petición indirecta positiva. Registrar la evidencia de F y la decisión de la tarjeta. |
| S3 | *We step into the garden.* ⏎ Could you send me a photo of the garden? | Petición directa con el mismo estado de partida que S2. |

## Evidencia y criterio de revisión

Guardar por turno solo material sintético en carpetas de evidencia separadas. Conservar la solicitud sin encabezados, los mensajes de entrada en orden, la respuesta original y la publicada, el perfil, el nivel y su progreso, el techo, las filas de historial incluidas, el origen de la escena, las fuentes del recuerdo, el dictamen F y la tarjeta o motivo de descarte. Registrar modelo, proveedor, latencia, tokens de entrada, salida, razonamiento y caché, `finish_reason` y cargo informado. Conservar respuestas fallidas. Comprobar unicidad de la operación y del consumo local, ausencia de nuevo consumo al recuperar, ausencia de apéndices visibles y ausencia de emojis en la presentación. Marcar también los emojis en la salida original para distinguir generación y presentación.

Evaluar a ciegas las conversaciones completas con etiquetas X/Y. Puntuar hechos y continuidad, voz, iniciativa, variedad y familiaridad como «ausente», «parcial» o «clara», citando un par de respuestas por observación. Un dato inventado, una ubicación desmentida, una tarjeta tras negativa o una promesa de entrega sin disponibilidad se registra como defecto. Para la petición explícita, separar detector, evidencia F y disponibilidad. En la espontánea, dar valor a una propuesta coherente y registrar el motivo si no resulta elegible. Una muestra de tres personajes complementa las pruebas estructurales de los 72. La revisión de la Mini App en Telegram requiere una validación posterior.

## Presupuesto propuesto

32 inferencias principales como máximo. Cada versión tiene ocho turnos VIP y ocho gratuitos. Reapertura, recuperación, preparación de tarjetas y clonación de fixtures son operaciones locales sin inferencia adicional.

- Referencia histórica de la fase E: US$0.0458 por millón de tokens de entrada y US$0.27 por millón de salida, sin descuento por caché. Las tarifas vigentes se deben confirmar antes del primer envío.
- Estimación central: **61.280 tokens de entrada y unos 2.178 de salida**, aproximadamente **US$0.00339**. Se reutilizan las medias sintéticas de E para los dos perfiles como aproximación de A–F. La longitud de los turnos y de los apéndices reales puede diferir.
- Escenario conservador para dimensionar el ensayo: **84.800 tokens de entrada estimada** con guardas de 2.000 por turno gratuito y 3.300 por turno VIP, más **17.384 de salida máxima solicitada**. La salida aplica 384/650 en la base y 230/909 en el candidato según perfil y apéndices habilitados. Coste ilustrativo de **US$0.00858** a las tarifas históricas. El estimador local y el coste de cómputo impiden tratar esta cifra como un tope garantizado.
- **Presupuesto total propuesto US$0.010.** Antes de cada envío comprobar el presupuesto con el payload real, la tarifa vigente y el máximo solicitado. Detenerse ante un cargo desconocido, un modelo o proveedor distinto, un intento adicional o un saldo insuficiente para la siguiente llamada. No cargar la clave en el ensayo simulado y no guardarla en archivos ni evidencias.

## Prueba focalizada propuesta tras las respuestas reales

En el candidato, la respuesta original no contiene D en ninguna de las 8 solicitudes ni F en ninguna de las 14. Todos esos turnos terminaron con `stop` y dejaron margen de salida. En Maya se consumieron 24–76 tokens de los 428–541 disponibles. El registro histórico `learning.status=invalid` agrupaba ausencia, formato y evidencia. En la base ocurrió también omisión de D en 8/8. Los dos F que sí emitió ilustran otros fallos. S2 contiene una llave extra, no incluye diálogo y apunta a un rango que excede el turno citado. S3 tiene JSON válido pero cita un carácter de un turno antiguo que no respalda la solicitud actual. Los datos no acreditan que la redacción cause la omisión del proveedor.

| Lote | Llamadas máximas | Qué conserva y qué comprueba |
| --- | ---: | --- |
| Maya M1, con memoria, y Malik K3, llegada espontánea | 4 | Cada caso con 0731 y 1017 en Wafer `wafer/us`, desde las mismas semillas. Congelar mensajes, temperatura, techo de tokens y razonamiento. Cambiar únicamente el identificador de modelo en el transporte aislado. Guardar D/F pedido, emitido, JSON válido, evidencia, diálogo visible, coste y latencia. Un F negativo o incierto válido se distingue de una oportunidad perdida. |
| Maya M6, biblioteca y petición de una foto de la cocina | 1 | 0731. Comprobar escena vigente, evidencia explícita local y requisitos comerciales. No solicitar F para esa foto ni generar medios. |
| Maya M7 y M8, a 40/90 y 72/90 | 2 | 0731. Dos ramas independientes con el mismo contexto y techo. Revisar conducta, iniciativa, referencias al trabajo y franqueza, preservando consentimiento y autonomía. |

Máximo propuesto de **7 llamadas y US$0.006**. Estimación central inferior a US$0.001 con la longitud observada en fase G, admitiendo respuestas y apéndices algo más largos. Verificar tarifa vigente, tope por solicitud y acumulado antes de cada envío. Detener ante un cargo desconocido, proveedor distinto o agotamiento de presupuesto. Sin reintentos, fallback, generación de medios ni cambios de modelo en la aplicación.

El catálogo público de `wafer/us` muestra US$0.0458 de entrada y US$0.27 de salida por millón para 0731, y US$0.036/US$0.50 para `deepseek/deepseek-v4.1-flash-1017`. Con unas 1.300 entradas y 35 salidas por turno, ambos rondan US$0.00007. 1017 cuesta más por cada token generado. Ambos declaran soporte de salida estructurada. Eso no acredita que cumplan mejor estos apéndices en modo texto ni justifica cambiar el modelo con una muestra de dos casos. [Catálogo 0731](https://openrouter.ai/api/v1/models/deepseek/deepseek-v4-flash-0731/endpoints) · [Catálogo 1017](https://openrouter.ai/api/v1/models/deepseek/deepseek-v4.1-flash-1017/endpoints)
