# Relatório real do engine-registry (2026-12-16)

Quadro narrado: `engine-registry-relatorio-real-2026-12-16.html` (pasta `visual-explanations/boards/`), spec em `2026-12-16-board-relatorio-real.json`, gerada por `2026-12-16-board-relatorio-real.gen.mjs`. Nada foi alterado, publicado ou instalado.

## Achados

- Publicado: engine-kit 0.2.21 (npm, 15/12 23:09 BRT), mcp-gateway 0.17.20, casa-de-embeddings 0.3.13, Agent Launcher 1.3.25 (16/12 09:42).
- Vox Engine: última release 0.33.8 (19/11). O catálogo (`manifest.json`, main e develop) lista 0.33.4; `tests/test-manifest-versions.mjs --live` falha. A develop também está atrás da main em casa 0.3.13 e Agent Launcher 1.3.25.
- Medido: `engine-kit list` 0,46 s, pico de 98 MB de working set e 89 MB de commit; `npm test` completo verde, pico de 76,9 MB de commit somado (amostragem de 0,5 s).
- Decisão aberta do dono: esquema de confiança (pendência 3a178e), recomendação D; fontes em `2026-11-09-confianca-do-registry-sem-custodia-de-chave.md`.
