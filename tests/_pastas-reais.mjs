// tests/_pastas-reais.mjs — fotografia das pastas reais do dono (~/.engine-kit e %LOCALAPPDATA%/engine-kit), para o teste provar que não as tocou.
//
// Importado e chamado ANTES de o teste isolar HOME e LOCALAPPDATA: depois disso o `homedir()` e a pasta temporária dos testes já apontam para a pasta isolada.
import { pastaTmpDoProduto } from "./_tmp.mjs";
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const tmpDosTestes = pastaTmpDoProduto();

/** Caminho e mtime de tudo sob `raiz`, ordenados, menos a pasta temporária dos testes (`_tmp.mjs`). */
export const arvore = (raiz) => {
  const out = [];
  const anda = (d) => { try { for (const n of readdirSync(d)) { const p = join(d, n); if (p === tmpDosTestes) { continue; } out.push(`${p}|${statSync(p).mtimeMs}`); if (statSync(p).isDirectory()) { anda(p); } } } catch { /* pasta ausente */ } };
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
