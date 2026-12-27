// test-doctor-verify-extracao-em-curso.mjs — uma extração em curso no cache de conferência não é "velha" pelo mtime da pasta.
//
// O `fetch` extrai o .tgz em `<verifyRoot>/<motor>-<versão>`; o mtime dessa pasta só muda quando entra uma entrada direta nela, e o tar com árvore `package/` escreve fundo, sem tocá-la.
// `staleVerify` olhava só o mtime da pasta: um `doctor --fix` concorrente apagaria a extração em andamento. Agora a idade é a do arquivo ou pasta mais recente da árvore.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME e TEMP numa pasta temporária; nada é baixado nem lançado.
//
//   node tests/test-doctor-verify-extracao-em-curso.mjs
import "./_tmp.mjs";
import "./_casa-isolada.mjs";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { staleVerify, verifyRoot } = await import("../kit/diagnose.mjs");
const { LOCK_STALE_MS } = await import("../kit/provision.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 400)}` : ""}`); };

const raiz = verifyRoot();
const passado = new Date(Date.now() - 2 * LOCK_STALE_MS), agora = new Date();
const velho = (...ps) => { for (const p of ps) utimesSync(p, passado, passado); };
const arvore = (nome, { recente }) => {
  const pasta = join(raiz, nome), pkg = join(pasta, "package"), fundo = join(pkg, "src", "lib"), arquivo = join(fundo, "a.js");
  mkdirSync(fundo, { recursive: true });
  writeFileSync(arquivo, "x");
  writeFileSync(join(pkg, "package.json"), "{}");
  velho(arquivo, join(pkg, "package.json"), fundo, join(pkg, "src"), pkg, pasta);
  if (recente) utimesSync(recente(pasta, pkg, fundo, arquivo), agora, agora);
  return pasta;
};

const emCurso = arvore("vxk-1.0.0", { recente: (_p, _k, _f, arquivo) => arquivo });
const emCursoRaso = arvore("vxk-1.0.1", { recente: (_p, pkg) => pkg });
const emCursoFundo = arvore("vxk-1.0.2", { recente: (_p, _k, fundo) => fundo });
const parada = arvore("vxk-1.0.3", { recente: null });
const soltoVelho = join(raiz, "vxk-1.0.3-vxk.tgz");
writeFileSync(soltoVelho, "x"); velho(soltoVelho);
const soltoNovo = join(raiz, "vxk-1.0.4-vxk.tgz");
writeFileSync(soltoNovo, "x");

const velhas = staleVerify();
check("pasta de mtime antigo com arquivo fundo recente (extração em curso): fica", !velhas.includes(emCurso), velhas.join(" | "));
check("pasta de mtime antigo com a subpasta direta recente: fica", !velhas.includes(emCursoRaso));
check("pasta de mtime antigo com subpasta funda recente: fica", !velhas.includes(emCursoFundo));
check("pasta toda antiga (extração abandonada): é velha", velhas.includes(parada));
check("arquivo solto antigo: é velho; o recente fica", velhas.includes(soltoVelho) && !velhas.includes(soltoNovo));

console.log(failures === 0 ? "\n== TUDO VERDE ==" : `\n== ${failures} FALHA(S) ==`);
process.exit(failures === 0 ? 0 : 1);
