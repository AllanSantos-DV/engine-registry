// guarda-pastas-reais-fim.mjs — fecha a guarda da suíte: falha, listando o que mudou, se as pastas reais de `guarda-pastas-reais-inicio.mjs` mudaram durante a cadeia.
//
// Duas causas possíveis. (1) Um teste tocou a pasta real: ele não isolou HOME/USERPROFILE/LOCALAPPDATA antes de importar o kit. (2) Outro processo do dono rodou durante a suíte:
// `doctor`, `info`, `fetch --dry-run` e `list --registry` reescrevem o cache do registry em ~/.engine-kit/manifest.json. `ENGINE_KIT_HOME` não move esse cache
// (kit/resolve.mjs usa `homedir()`), então apontá-lo para fora não evita nem atribui a mudança.
// Só a reescrita desse cache (entrada `alterado`) é informada sem falhar, porque outro processo do dono a faz a qualquer hora; criar ou remover o arquivo, ou qualquer outra entrada, falha.
// Para atribuir uma falha: rode os testes um a um entre os dois guardas:
//   node tests/guarda-pastas-reais-inicio.mjs && node tests/<teste>.mjs && node tests/guarda-pastas-reais-fim.mjs
import { fecharGuarda } from "./_pastas-reais.mjs";

const CACHE_DO_REGISTRY = /^alterado .*\.engine-kit[\\/]manifest\.json /;
const todas = fecharGuarda();
const cache = todas.filter((l) => CACHE_DO_REGISTRY.test(l));
const mudou = todas.filter((l) => !CACHE_DO_REGISTRY.test(l));
if (cache.length) console.log(`informativo: o cache do registry foi reescrito (qualquer sessão do kit o reescreve; a atribuição a cada teste está nos cabeçalhos): ${cache.join("; ")}`);
if (mudou.length) {
  console.error(`FALHA: ${mudou.length} entrada(s) das pastas reais mudaram durante a suíte:\n  ${mudou.join("\n  ")}`);
  console.error("Causas: um teste sem isolamento tocou a pasta real, ou outra sessão do kit a escreveu (cache do registry em ~/.engine-kit/manifest.json). Como atribuir: ver o cabeçalho de tests/guarda-pastas-reais-fim.mjs.");
  process.exit(1);
}
