// test-guarda-pastas-reais.mjs — a guarda da suíte (`guarda-pastas-reais-inicio.mjs` e `-fim.mjs`) falha quando uma pasta fotografada muda e passa quando não muda.
//
// As raízes reais do dono nunca são tocadas: `ENGINE_KIT_GUARDA_RAIZ` aponta a guarda para duas raízes de fixture e `ENGINE_KIT_GUARDA_ESTADO` para um arquivo de estado de fixture.
// Uma das raízes é a `engine-kit` do LOCALAPPDATA da fixture, onde o `_tmp.mjs` de cada processo da guarda cria e apaga a pasta `tmp`: a guarda passa só se a deixa de fora.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP numa pasta dentro do repo (TEMP dentro do HOME).
//
//   node tests/test-guarda-pastas-reais.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, rmSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const HOME = fileURLToPath(new URL("../.probe.tmp/guarda-pastas-reais", import.meta.url));
rmSync(HOME, { recursive: true, force: true });
const raizA = join(HOME, ".engine-kit"), raizB = join(HOME, "local", "engine-kit"), estado = join(HOME, "estado.json");
const ambiente = {
  HOME, USERPROFILE: HOME, APPDATA: join(HOME, "appdata"), LOCALAPPDATA: join(HOME, "local"), ENGINE_KIT_HOME: join(HOME, "kit-home"), TEMP: join(HOME, "tmp"), TMP: join(HOME, "tmp"),
  ENGINE_KIT_GUARDA_RAIZ: [raizA, raizB].join(delimiter), ENGINE_KIT_GUARDA_ESTADO: estado,
};
for (const d of [raizA, raizB, ambiente.APPDATA, ambiente.TEMP]) mkdirSync(d, { recursive: true });

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const guarda = (qual) => {
  const r = spawnSync(process.execPath, [fileURLToPath(new URL(`./guarda-pastas-reais-${qual}.mjs`, import.meta.url))], { env: { ...process.env, ...ambiente }, encoding: "utf8", windowsHide: true, timeout: 60000 });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};
const escrever = (p, texto) => { mkdirSync(join(p, ".."), { recursive: true }); writeFileSync(p, texto); };
const adiantar = (p) => { const t = new Date(Date.now() + 5000); utimesSync(p, t, t); };

const cache = join(raizA, "manifest.json"), trust = join(raizB, "trust.json");
escrever(cache, "{}");
escrever(trust, "{}");

check("abertura grava o estado fora das raízes", guarda("inicio").code === 0 && existsSync(estado));
const igual = guarda("fim");
check("sem mudança: o fechamento passa e apaga o estado (a pasta tmp do produto fica de fora)", igual.code === 0 && !existsSync(estado), `${igual.code} ${igual.out}`);

guarda("inicio");
writeFileSync(cache, '{"mudou":true}');
adiantar(cache);
const reescrito = guarda("fim");
check("cache do registry reescrito: o fechamento só informa e passa", reescrito.code === 0 && /informativo/.test(reescrito.out) && reescrito.out.includes(cache), `${reescrito.code} ${reescrito.out}`);

guarda("inicio");
writeFileSync(trust, '{"mudou":true}');
adiantar(trust);
const alterado = guarda("fim");
check("arquivo alterado: o fechamento falha e lista o arquivo", alterado.code === 1 && alterado.out.includes(`alterado ${trust}`), `${alterado.code} ${alterado.out}`);
check("a falha diz as duas causas e como atribuir", /sess[ãa]o do kit/.test(alterado.out) && /teste/.test(alterado.out) && /manifest\.json/.test(alterado.out) && /atribuir/.test(alterado.out), alterado.out);
check("o estado é apagado também na falha", !existsSync(estado));

guarda("inicio");
const novo = join(raizB, "verify", "asset.tgz");
escrever(novo, "x");
const criado = guarda("fim");
check("arquivo criado: o fechamento falha e lista o arquivo", criado.code === 1 && criado.out.includes(`criado   ${novo}`), `${criado.code} ${criado.out}`);
rmSync(join(raizB, "verify"), { recursive: true, force: true });

guarda("inicio");
unlinkSync(trust);
const removido = guarda("fim");
check("arquivo removido: o fechamento falha e lista o arquivo", removido.code === 1 && removido.out.includes(`removido ${trust}`), `${removido.code} ${removido.out}`);
escrever(trust, "{}");

const semAbertura = guarda("fim");
check("fechamento sem abertura falha alto, em vez de passar", semAbertura.code !== 0 && /sem fotografia de abertura/.test(semAbertura.out), `${semAbertura.code} ${semAbertura.out}`);

rmSync(raizA, { recursive: true, force: true });
guarda("inicio");
mkdirSync(raizA, { recursive: true });
check("raiz ausente que passa a existir: o fechamento falha", guarda("fim").code === 1);

rmSync(HOME, { recursive: true, force: true });
console.log(failures ? `\n== ${failures} FALHA(S) ==` : "\n== TUDO VERDE ==");
process.exitCode = failures ? 1 : 0;
