// tests/_pastas-reais.mjs — fotografia das pastas reais do dono (~/.engine-kit e %LOCALAPPDATA%/engine-kit), para o teste provar que não as tocou.
//
// Importado e chamado ANTES de o teste isolar HOME e LOCALAPPDATA: depois disso o `homedir()` e a pasta temporária dos testes já apontam para a pasta isolada.
import { pastaTmpDoProduto } from "./_tmp.mjs";
import { lstatSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const tmpDosTestes = pastaTmpDoProduto();

/**
 * Caminho e mtime de tudo sob `raiz`, ordenados, menos a pasta temporária dos testes (`_tmp.mjs`). Link é registrado como entrada e não é seguido (um laço de links não prende a varredura). Raiz inexistente é `<raiz>|ausente`; o erro de leitura de uma pasta ou de uma entrada
 * vira `<caminho>|ilegível:<código>` naquela linha e a varredura segue: nenhum erro é engolido nem faz duas fotografias diferentes parecerem iguais.
 */
export const arvore = (raiz) => {
  const out = [];
  const estado = (e) => (e.code === "ENOENT" ? "ausente" : `ilegível:${e.code ?? "?"}`);
  const anda = (d) => {
    let nomes;
    try { nomes = readdirSync(d); } catch (e) { out.push(`${d}|${estado(e)}`); return; }
    for (const n of nomes) {
      const p = join(d, n);
      if (p === tmpDosTestes) { continue; }
      try { const s = lstatSync(p); out.push(`${p}|${s.mtimeMs}`); if (s.isDirectory()) { anda(p); } } catch (e) { out.push(`${p}|ilegível:${e.code ?? "?"}`); }
    }
  };
  anda(raiz);
  return out.sort().join("\n");
};

/**
 * @returns {{raizes:string[], conferir:(check:(nome:string, ok:boolean)=>void)=>void}} `conferir` registra um check por pasta real: ela está como estava na fotografia.
 */
export function fotografarPastasReais() {
  const raizes = [join(homedir(), ".engine-kit"), join(process.env.LOCALAPPDATA ?? join(homedir(), ".cache"), "engine-kit")];
  const antes = raizes.map(arvore);
  return { raizes, conferir: (check) => raizes.forEach((raiz, i) => check(`${raiz} não mudou`, arvore(raiz) === antes[i])) };
}
