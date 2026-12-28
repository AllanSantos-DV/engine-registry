// test-cadeia.mjs — a cadeia do `npm test` nunca sai com erro calada.
//
// O que precisa ser verdade:
//   • cada passo é anunciado antes de rodar, então o log diz o que estava em curso mesmo se tudo morrer;
//   • um passo que sai diferente de zero vira uma linha FALHA com o arquivo e o motivo, inclusive quando não imprime nada;
//   • o passo que passa do prazo é encerrado e dito;
//   • a cadeia para na primeira falha e sai 1; sem falha, sai 0;
//   • o código de falha de inicialização do Windows é explicado;
//   • o `npm test` roda por este corredor.
import "./_tmp.mjs";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { motivoDaSaida } from "./_cadeia.mjs";

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${cond ? "" : ` — ${detail}`}`); };

const dir = mkdtempSync(join(tmpdir(), "cadeia-"));
const passo = (nome, codigo) => { const f = join(dir, `${nome}.mjs`); writeFileSync(f, codigo); return f; };
const bom = passo("bom", `console.log("rodou o bom");`);
const mudo = passo("mudo", `process.exit(1);`);
const preso = passo("preso", `setInterval(() => {}, 1000);`);
const depois = passo("depois", `console.log("rodou o depois");`);

const roda = (args, env = {}) => spawnSync(process.execPath, [join(import.meta.dirname, "_cadeia.mjs"), ...args], { encoding: "utf8", windowsHide: true, env: { ...process.env, ...env }, timeout: 60_000 });

const ok = roda([bom, depois]);
check("sem falha sai 0 e roda todos", ok.status === 0 && /rodou o bom/.test(ok.stdout) && /rodou o depois/.test(ok.stdout), `${ok.status} ${ok.stdout}`);
check("cada passo é anunciado antes de rodar", ok.stdout.indexOf("bom.mjs") < ok.stdout.indexOf("rodou o bom"), ok.stdout);

const calado = roda([bom, mudo, depois]);
check("passo que sai 1 calado vira FALHA com o arquivo e o código", /^ FALHA .*mudo\.mjs.*código 1\b/m.test(calado.stdout), calado.stdout);
check("a cadeia para na primeira falha e sai 1", calado.status === 1 && !/rodou o depois/.test(calado.stdout), `${calado.status} ${calado.stdout}`);

const lento = roda([preso, depois], { ENGINE_KIT_PRAZO_DO_TESTE_MS: "500" });
check("passo que passa do prazo é encerrado e dito", lento.status === 1 && /^ FALHA .*preso\.mjs.*prazo/m.test(lento.stdout), `${lento.status} ${lento.stdout}`);

const dll = motivoDaSaida({ status: 3221225794, signal: null });
check("0xC0000142 é explicado como processo que o Windows não iniciou", /0xC0000142/.test(dll) && /não iniciou/.test(dll), dll);
check("um código alto sem nome conhecido sai em hexadecimal", /0xC0000999/.test(motivoDaSaida({ status: 0xc0000999, signal: null })));
check("sinal é dito pelo nome", /SIGKILL/.test(motivoDaSaida({ status: null, signal: "SIGKILL" })));

const teste = JSON.parse(readFileSync(join(import.meta.dirname, "..", "package.json"), "utf8")).scripts.test;
check("o npm test roda pelo corredor", /^node tests\/_cadeia\.mjs /.test(teste) && !teste.includes("&&"), teste.slice(0, 80));

console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
