# Plan vigente — continuidad y secuencia
Fecha: 26/11/2026. Documentación aprobada e incorporada sin staging ni commit. Base funcional C:/Users/user/TabooRealm-Backups/C-Commit-367d42fd-88ca-4c26-ac19-907ccb1d9d0f/Repository, rama release/character-personalities-c, HEAD e3a1aa8525868416f19740a5a442183c5acf0457. Véase CONTINUITY_HANDOFF.md para evidencia y permisos.

| Bloque | Estado y próximo permiso |
|---|---|
| A+B | Cerrados y versionados en 7d695e2b0b317cc53ec30ac48548d4e225d81d0c; no reabrir |
| C | Cerrado y versionado en e3a1aa8525868416f19740a5a442183c5acf0457 |
| E | Análisis/comparación aprobados; consolidado preparado y validado localmente; instalación manual y verificación real pendientes |
| D | Análisis preliminar realizado; diseño definitivo y aprobación antes de implementación |
| F | Análisis preliminar realizado; diseño definitivo y aprobación antes de implementación |
| Piloto Runware | Previstas 8 imágenes: los mismos 4 personajes en niveles 3 y 4; posteriormente los 68 restantes. Ejecutor antiguo f1e61 preparado para 4, sin adaptar ni ejecutar; sin autorización de ejecución/gasto |
| Publicación | Main/GitHub/Vercel y E2E reales pendientes, no autorizados por cierres locales |
| BL23-B5 | Validación económica real pendiente de staging; USD 0 hasta autorización |

Secuencia vigente: documentación aprobada e incorporada sin commit → diseño técnico definitivo D → aprobación e implementación local de D → diseño técnico definitivo F → aprobación e implementación local de F → completar D y F y coordinar el plan SQL definitivo → instalación manual de migraciones en Turso por el propietario → verificaciones y activaciones autorizadas. No instalar migraciones en Turso antes de completar D y F. E sigue preparado, sin cambios remotos acreditados. Cualquier nuevo DDL D/F requiere aprobación independiente y se coordinará con las migraciones pendientes; no se añade por suposición al consolidado histórico. Las pruebas reales, el piloto y el despliegue siguen sujetos a permisos separados.

Tras completar D y F, para lanzamiento, reutilizar infraestructura principal existente como entorno controlado: respaldar Turso/R2, preservar derechos y operaciones, controlar escritores y versiones, instalar/verificar manualmente solo lo ausente, integrar candidato sin perder archivos locales del original y planificar publicación única con activaciones separadas. Validar Telegram, pagos de prueba, R2 privado y consistencia, Runware autorizado, crons/workers y recuperación. No backend rollback histórico ni importación automática de pool; Elusarca deshabilitado.

TABOO_REALM_PLAN_CIERRE_MVP.md del original es fuente histórica no versionada en este candidato. Sus referencias a pedir BL01, bases anteriores, Node 24 y BL23 pendiente no sustituyen este plan. Los entornos aprobados usan Node 22.23.5; no instalar ni repetir builds para comprobarlo ahora.
