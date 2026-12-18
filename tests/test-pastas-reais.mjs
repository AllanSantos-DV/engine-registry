// test-pastas-reais.mjs — a fotografia das pastas reais (`_pastas-reais.mjs`) não deixa erro passar por "igual".
//
// O que precisa ser verdade:
//   • pasta-raiz inexistente é um estado explícito (`ausente`), diferente de pasta vazia;
//   • raiz que não se lê por outro motivo (aqui, um arquivo no lugar da pasta) vira `ilegível:<código>`, comparável, e não texto vazio;
//   • link (quebrado ou para uma pasta) é registrado como entrada, sem ser seguido: a varredura segue pelas demais entradas e um laço de links termina;
//   • o que muda de verdade muda a fotografia.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA e ENGINE_KIT_HOME isolados; só cria pastas na tmp da rodada.
//
//   node tests/test-pastas-reais.mjs
import "./_tmp.mjs";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { arvore } from "./_pastas-reais.mjs";

const RUN = mkdtempSync(join(tmpdir(), "ee-pastas-"));
let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };

const vazia = join(RUN, "vazia"), ausente = join(RUN, "ausente"), arquivo = join(RUN, "arquivo.txt");
mkdirSync(vazia);
writeFileSync(arquivo, "x");
const fa = arvore(ausente), fv = arvore(vazia), fr = arvore(arquivo);
check("raiz inexistente: estado explícito `ausente`", /\|ausente$/.test(fa) && fa.includes(ausente), JSON.stringify(fa));
check("raiz inexistente difere de pasta vazia", fa !== fv && fv === "", JSON.stringify({ fa, fv }));
check("raiz que não é pasta: `ilegível:<código>`, não vazio", /\|ilegível:\w+$/.test(fr), JSON.stringify(fr));

const mista = join(RUN, "mista");
mkdirSync(mista);
writeFileSync(join(mista, "a.txt"), "a");
writeFileSync(join(mista, "c.txt"), "c");
// Junction não exige privilégio no Windows (no POSIX vira link simbólico): o caso do link roda sempre.
const alvo = join(RUN, "alvo-do-link");
mkdirSync(alvo);
symlinkSync(alvo, join(mista, "b-link"), "junction");
rmSync(alvo, { recursive: true });
const foto = arvore(mista);
check("as entradas legíveis entram na fotografia", foto.includes("a.txt|") && foto.includes("c.txt|"), foto);
check("link quebrado: a entrada é registrada e a varredura segue até a última", /b-link\|\d/.test(foto) && foto.includes("c.txt|"), foto);

const laco = join(RUN, "laco");
mkdirSync(join(laco, "sub"), { recursive: true });
symlinkSync(laco, join(laco, "sub", "volta"), "junction");
const entradasDoLaco = arvore(laco).split("\n");
check("link para pasta não é seguido: o laço termina com duas entradas", entradasDoLaco.length === 2 && entradasDoLaco.some((l) => /volta\|\d/.test(l)), entradasDoLaco.slice(0, 4).join(" ; "));
writeFileSync(join(mista, "d.txt"), "d");
check("arquivo novo muda a fotografia", arvore(mista) !== foto);

rmSync(RUN, { recursive: true, force: true });
console.log(failures ? `\n== ${failures} FALHA(S) ==` : "\n== TUDO VERDE ==");
process.exit(failures ? 1 : 0);
