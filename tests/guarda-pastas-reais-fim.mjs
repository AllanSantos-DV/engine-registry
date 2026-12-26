// guarda-pastas-reais-fim.mjs — fecha a guarda da suíte: falha, listando o que mudou, se as pastas reais de `guarda-pastas-reais-inicio.mjs` mudaram durante a cadeia.
//
// Duas causas possíveis. (1) Um teste tocou a pasta real: ele não isolou HOME/USERPROFILE/LOCALAPPDATA antes de importar o kit. (2) Outro processo do dono rodou durante a suíte:
// `doctor`, `info`, `fetch --dry-run` e `list --registry` reescrevem o cache do registry em ~/.engine-kit/manifest.json. `ENGINE_KIT_HOME` não move esse cache
// (kit/resolve.mjs usa `homedir()`), então apontá-lo para fora não evita nem atribui a mudança.
// Para atribuir: feche as outras sessões do kit e repita; se persistir, rode os testes um a um entre os dois guardas:
//   node tests/guarda-pastas-reais-inicio.mjs && node tests/<teste>.mjs && node tests/guarda-pastas-reais-fim.mjs
import { fecharGuarda } from "./_pastas-reais.mjs";

const mudou = fecharGuarda();
if (mudou.length) {
  console.error(`FALHA: ${mudou.length} entrada(s) das pastas reais mudaram durante a suíte:\n  ${mudou.join("\n  ")}`);
  console.error("Causas: um teste sem isolamento tocou a pasta real, ou outra sessão do kit a escreveu (cache do registry em ~/.engine-kit/manifest.json). Como atribuir: ver o cabeçalho de tests/guarda-pastas-reais-fim.mjs.");
  process.exit(1);
}
