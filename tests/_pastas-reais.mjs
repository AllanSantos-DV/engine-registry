// tests/_pastas-reais.mjs — fotografia das pastas reais do dono (~/.engine-kit e %LOCALAPPDATA%/engine-kit), para o teste provar que não as tocou.
//
// Importado e chamado ANTES de o teste isolar HOME e LOCALAPPDATA: depois disso o `homedir()` e a pasta temporária dos testes já apontam para a pasta isolada.
import { pastaTmpDoProduto } from "./_tmp.mjs";
import { lstatSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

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

const reais = () => [join(homedir(), ".engine-kit"), join(process.env.LOCALAPPDATA ?? join(homedir(), ".cache"), "engine-kit")];

/**
 * @returns {{raizes:string[], conferir:(check:(nome:string, ok:boolean)=>void)=>void}} `conferir` registra um check por pasta real: ela está como estava na fotografia.
 */
export function fotografarPastasReais() {
  const raizes = reais();
  const antes = raizes.map(arvore);
  return { raizes, conferir: (check) => raizes.forEach((raiz, i) => check(`${raiz} não mudou`, arvore(raiz) === antes[i])) };
}

const ESTADO = fileURLToPath(new URL("../../.guarda-pastas-reais.json", import.meta.url));
const estadoDoGuarda = () => process.env.ENGINE_KIT_GUARDA_ESTADO ?? ESTADO;
const entradas = (foto) => new Map(foto.split("\n").filter(Boolean).map((l) => [l.slice(0, l.lastIndexOf("|")), l.slice(l.lastIndexOf("|") + 1)]));
const quando = (v) => (/^[\d.]+$/.test(v) ? new Date(Number(v)).toISOString() : v);

/**
 * Abertura da guarda da suíte: fotografa as pastas reais (`ENGINE_KIT_GUARDA_RAIZ`, separadas por `path.delimiter`, as substitui; só o teste da guarda a usa) no arquivo de estado
 * (`ENGINE_KIT_GUARDA_ESTADO`; default `.guarda-pastas-reais.json` ao lado do repositório, fora dele e das pastas fotografadas). O nome é fixo porque os passos de uma cadeia não têm um pai comum estável (no Git Bash do Windows cada
 * comando tem um pai diferente): uma cadeia por vez. Uma cadeia que parou no meio deixa o arquivo, e a próxima abertura o sobrescreve.
 */
export function abrirGuarda() {
  const raizes = process.env.ENGINE_KIT_GUARDA_RAIZ?.split(delimiter) ?? reais();
  writeFileSync(estadoDoGuarda(), JSON.stringify({ raizes, fotos: raizes.map(arvore) }));
}

/**
 * Fechamento da guarda: refotografa as raízes da abertura, apaga o arquivo de estado e lista o que mudou. Sem fotografia de abertura lança: não há como afirmar que nada mudou.
 * @returns {string[]} uma linha por entrada criada, removida ou alterada (vazio se nada mudou).
 */
export function fecharGuarda() {
  const estado = estadoDoGuarda();
  let aberta;
  try { aberta = JSON.parse(readFileSync(estado, "utf8")); } catch (e) { throw new Error(`sem fotografia de abertura em ${estado} (${e.code ?? e.message}): rode tests/guarda-pastas-reais-inicio.mjs antes`); }
  rmSync(estado, { force: true });
  return aberta.raizes.flatMap((raiz, i) => {
    const antes = entradas(aberta.fotos[i]), depois = entradas(arvore(raiz));
    return [
      ...[...depois].filter(([p]) => !antes.has(p)).map(([p, v]) => `criado   ${p} (${quando(v)})`),
      ...[...antes].filter(([p]) => !depois.has(p)).map(([p]) => `removido ${p}`),
      ...[...depois].filter(([p, v]) => antes.has(p) && antes.get(p) !== v).map(([p, v]) => `alterado ${p} (${quando(antes.get(p))} -> ${quando(v)})`),
    ];
  });
}
