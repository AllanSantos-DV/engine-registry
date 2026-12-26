// guarda-pastas-reais-inicio.mjs — abre a guarda da suíte: fotografa ~/.engine-kit e %LOCALAPPDATA%/engine-kit reais (a `tmp` dos testes fica de fora).
// Primeiro passo da cadeia `npm test` depois do orçamento; `guarda-pastas-reais-fim.mjs`, o último, compara e falha se algo mudou.
//
//   node tests/guarda-pastas-reais-inicio.mjs
import { abrirGuarda } from "./_pastas-reais.mjs";

abrirGuarda();
