# AutoChat

- Instala dependencias con `npm ci`; valida con `npm test` y `npm run build`; empaqueta con `npm run dist`.
- Usa TypeScript estricto. No añadas comentarios inline.
- Mantén atómicas las transiciones de `src/main/conversation.ts`: cambia conjuntamente el estado relacionado antes de persistirlo y publicarlo.
- No registres claves, contenido del chat, memoria, prompts ni cuerpos o errores crudos de los proveedores. Los logs solo admiten estados conocidos y métricas numéricas.
- No versionees datos locales, credenciales, resultados de compilación ni `.codex/`.
