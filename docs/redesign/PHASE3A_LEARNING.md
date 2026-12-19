# Fase 3A — aprendizaje semántico selectivo

La ruta aplica las declaraciones claras y los acuerdos corroborados con la proyección de fase 2. Para las declaraciones que requieren interpretación, 044 guarda referencias a la operación, fuente, generación de consentimiento, orden y perfil de financiación. La cola no almacena texto ni respuestas del extractor. Los intervalos y las claves los construye el servidor. Solo se presenta al extractor el tramo directo admisible en el mensaje canónico del usuario. La selección de índices se valida frente a los candidatos originales y frente al estado actual antes de usar el escritor único `saveMemory`.

La fase usa el mismo modelo de chat y conserva los perfiles de memoria. Los perfiles básicos recuperan recuerdos confirmados seleccionados con el presupuesto existente; los avanzados mantienen mayor capacidad de contexto y de memoria y conservan las capacidades visuales. Los hechos personales no aumentan el vínculo por sí solos. Las experiencias compartidas y los acuerdos requieren las fuentes y corroboraciones ya exigidas por la fase 2. El contexto relacional parte de la evidencia, respeta límites y conserva el techo del nivel de producto.

## Configuración y reversión

- Sin `CONVERSATION_SEMANTIC_LEARNING`, chat y recuperación mantienen el comportamiento anterior. 044 es aditiva.
- `compare` conserva D en los perfiles autorizados. El trabajo auxiliar registra selecciones verificadas, superposición con D y métricas de cola con cero promociones.
- `active` elimina D del turno principal y permite aplicar evidencia validada al terminar el trabajo. La ruta sigue haciendo una inferencia conversacional. Los trabajos admitidos en comparación solo pueden comparar. Si 044 falta o sus definiciones no coinciden, se conserva la ruta anterior.
- El cron atiende estos trabajos después de sus tareas existentes y con hasta ocho segundos de presupuesto. Hay hasta cuatro intentos reintentables, con retraso creciente. Un trabajo diferido no impide aplicar el siguiente. Las correcciones más recientes, la revisión y la generación protegen cada escritura. La cola prioriza correcciones y límites, con antigüedad prioritaria a partir de diez minutos.
- Retirar la configuración detiene la extracción y conserva las correcciones, olvidos, consentimiento y recuerdos válidos en la autoridad. Para diagnóstico, el cron protegido informa candidatos, promociones, agotados, antigüedad, p95 y una señal al alcanzar 30 minutos. La referencia económica del 10 % se usa para observación.

## Validación y criterio de activación

La reproducción sintética de R0-04 deja el primer trabajo pendiente, publica el segundo y aplica su evidencia; el primero puede reintentarse después mediante la misma tarea. La comparación usa un candidato real de prueba y comprueba cero promociones frente a una declaración determinista. Las pruebas verifican también el rechazo de índices inválidos, la revocación durante el procesamiento y la competencia con una corrección posterior.

Antes de activar escrituras en un entorno real, etiquetar fuentes autorizadas en ambos idiomas por tipo, perfil y dificultad. Comparar selección y promoción esperadas con el resultado por fuente. Medir precisión, cobertura de candidatos, recall, promociones incorrectas, llamadas auxiliares sobre turnos, agotados y p95 de cola. Probar la ventana completa de recuperación y la conservación de las correcciones al desactivar. El objetivo de cola en carga nominal es p95 de hasta 10 minutos. Las pruebas con transporte simulado acreditan los controles y el flujo de escritura. La decisión de activar queda pendiente de la validación autorizada con inferencias reales.
