// test-log-da-subida.mjs — diagnóstico da subida do motor: a saída do motor que o `lifecycle` sobe vai para <home>/run/boot.log e `engine-kit log <motor>` mostra o fim dele.
//
// O que precisa ser verdade:
//   • `lifecycle` grava a saída do motor que sobe em <home>/run/boot.log (a do motor que sobe e a do que morre);
//   • quando o motor não anuncia no prazo, a razão traz o fim do log com o token do anúncio e as sequências longas omitidos, e diz qual arquivo ler; log vazio diz "(vazio)";
//   • o motor que morre ao subir encerra a espera logo (3 s de janela para um vencedor da corrida anunciar, não o `bootTimeoutMs`) e a razão diz "saiu ao subir (código/sinal)" com o fim do log; se outra instância anuncia nessa janela, o lifecycle devolve esse anúncio;
//   • o token do anúncio que o motor apagou antes de falhar também é omitido do fim do log;
//   • o boot.log é de anexar: acima de 64 KiB é aparado (truncado) antes de lançar, no limite e abaixo é preservado; o filho mudo sobre um log antigo mostra "(vazio)", nunca o fim da subida anterior, e o que o filho escreve aparece; `launchDetached` devolve `from`, o tamanho do log antes de lançar, e `fimDoLog` lê dali em diante;
//   • `fimDoLog` insiste na leitura quando o sistema devolve menos bytes que o pedido;
//   • `launchDetached` mora no lifecycle (que o runtime já carrega) e o cliente compartilhado o reexporta: é a mesma função; `fimDoLog` também sai do lifecycle;
//   • `engine-kit log <motor>` só lê: mostra o fim do boot.log sem segredo (também de um log grande), diz com clareza quando não há log, tem --json, recusa motor fora do manifest e flag alheia;
//   • o verbo está no uso, no completion (com os motores), no README e no backlog.
// Hermético: HOME e ENGINE_KIT_HOME isolados; o motor é um daemon falso em 127.0.0.1:0 dentro da pasta do teste, nenhum daemon real é tocado; sem rede (um preload marca qualquer fetch).
//
//   node tests/test-log-da-subida.mjs
import "./_tmp.mjs";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { RUNTIME, SOBE } from "./_daemon-falso.mjs";

const RUN = mkdtempSync(join(tmpdir(), "ee-log-subida-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME });
const L = await import("../kit/lifecycle.mjs");
const client = await import("../kit/client.mjs");
const { resolve } = await import("../kit/resolve.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };

const TOKEN = "tok-do-anuncio-7";
const HEX = "9f8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c";

/** Motor de mentira com o entry `fonte` dentro de uma pasta própria do teste. */
const motor = (nome, fonte) => {
  const homeDir = join(RUN, "homes", nome);
  mkdirSync(join(homeDir, "bin"), { recursive: true });
  writeFileSync(join(homeDir, "bin", "package.json"), JSON.stringify({ name: nome, version: "1.0.0" }));
  writeFileSync(join(homeDir, "bin", "motor.mjs"), fonte);
  return { engine: { name: nome, kind: "daemon", homeDir, runtime: RUNTIME, install: { entry: "bin/motor.mjs" } }, entry: join(homeDir, "bin", "motor.mjs"), bootLog: join(homeDir, "run", "boot.log") };
};
const semSaude = async () => null;
const comSaude = async (rt) => { try { return (await fetch(`http://127.0.0.1:${rt.port}/health`)).ok ? { ok: true } : null; } catch { return null; } };

console.log("== a subida que não anuncia: a razão traz o fim do log ==");
{
  const m = motor("morre", [
    "console.log('abrindo a porta 4242');",
    "console.error('ERRO EADDRINUSE: porta 4242 ocupada');",
    `console.log('token=${TOKEN} chave=${HEX}');`,
    "process.exit(1);",
  ].join("\n"));
  mkdirSync(join(m.engine.homeDir, "run"), { recursive: true });
  writeFileSync(join(m.engine.homeDir, "run", "daemon.json"), JSON.stringify({ shutdownToken: TOKEN }));
  const t0 = Date.now();
  const r = await L.lifecycle(m.engine, m.entry, { healthCheck: semSaude, bootTimeoutMs: 60000 });
  const gasto = Date.now() - t0;
  check("o motor que morre ao subir devolve bem antes do prazo (60 s)", gasto < 15000, `${gasto}ms`);
  check("a causa diz que saiu ao subir, com o código e o arquivo do log", r.available === false && /saiu ao subir \(código 1\); fim de .*boot\.log: /.test(r.reason) && !/não anunciou/.test(r.reason), JSON.stringify(r));
  check("a razão traz o fim do log (a linha do erro do motor)", /EADDRINUSE/.test(r.reason), r.reason);
  check("a razão diz qual arquivo ler", r.reason.includes(m.bootLog), r.reason);
  check("a razão omite o token do anúncio e a sequência longa", !r.reason.includes(TOKEN) && !r.reason.includes(HEX) && /\[omitido\]/.test(r.reason), r.reason);
  const bruto = existsSync(m.bootLog) ? readFileSync(m.bootLog, "utf8") : "";
  check("o boot.log do home guarda a saída do motor (stdout e stderr)", /abrindo a porta/.test(bruto) && /EADDRINUSE/.test(bruto), bruto);
}

console.log("\n== motor mudo: o log vazio é dito ==");
{
  const m = motor("mudo", "process.exit(1);");
  const r = await L.lifecycle(m.engine, m.entry, { healthCheck: semSaude, bootTimeoutMs: 60000 });
  check("a razão diz que o log está vazio", r.available === false && /\(vazio\)/.test(r.reason) && r.reason.includes(m.bootLog), JSON.stringify(r));
}

console.log("\n== log antigo: o fim da subida anterior não vira o desta ==");
{
  const ANTIGA = "ERRO-DA-SUBIDA-ANTERIOR porta 4242 ocupada";
  const velho = (m) => { mkdirSync(join(m.engine.homeDir, "run"), { recursive: true }); writeFileSync(m.bootLog, `${ANTIGA}\n`); };
  const mudo = motor("mudo-antigo", "process.exit(1);"); velho(mudo);
  const r = await L.lifecycle(mudo.engine, mudo.entry, { healthCheck: semSaude, bootTimeoutMs: 60000 });
  check("filho mudo sobre log antigo: a razão diz (vazio) e não traz a linha antiga", r.available === false && /\(vazio\)/.test(r.reason) && !r.reason.includes("ANTERIOR"), JSON.stringify(r));
  check("a linha antiga segue no log (o log não é truncado)", readFileSync(mudo.bootLog, "utf8").includes(ANTIGA));
  const fala = motor("fala-antigo", "console.log('so-desta-subida');\nprocess.exit(1);"); velho(fala);
  const f = await L.lifecycle(fala.engine, fala.entry, { healthCheck: semSaude, bootTimeoutMs: 60000 });
  check("filho que escreve sobre log antigo: a razão traz a saída dele e não a antiga", /so-desta-subida/.test(f.reason) && !f.reason.includes("ANTERIOR"), JSON.stringify(f));
  const vivoMudo = motor("vivo-mudo-antigo", "setTimeout(() => process.exit(0), 4000);"); velho(vivoMudo);
  const v = await L.lifecycle(vivoMudo.engine, vivoMudo.entry, { healthCheck: semSaude, bootTimeoutMs: 1200 });
  check("filho vivo e mudo que não anuncia: a razão diz o prazo e (vazio), sem a linha antiga", /não anunciou em 1200ms/.test(v.reason) && /\(vazio\)/.test(v.reason) && !v.reason.includes("ANTERIOR"), JSON.stringify(v));
  const log = join(RUN, "from.log");
  writeFileSync(log, `${ANTIGA}\n`);
  const boot = L.launchDetached(process.execPath, log, ["-e", "process.exit(0)"]);
  check("launchDetached devolve o tamanho do log antes de lançar", boot.from === Buffer.byteLength(`${ANTIGA}\n`), JSON.stringify(boot));
  writeFileSync(log, `${ANTIGA}\nnova\n`);
  check("fimDoLog com from lê só dali em diante; sem from lê o log todo", L.fimDoLog(log, TOKEN, boot.from) === "nova" && L.fimDoLog(log, TOKEN).includes("ANTERIOR"), L.fimDoLog(log, TOKEN, boot.from));
}

console.log("\n== boot.log acima de 64 KiB é aparado antes de lançar ==");
{
  const LIMITE = 64 * 1024, log = join(RUN, "limite.log");
  const sobe = () => L.launchDetached(process.execPath, log, ["-e", "process.exit(0)"]);
  writeFileSync(log, "x".repeat(LIMITE + 1));
  const acima = sobe();
  check("log acima do limite é truncado e o from volta a 0", acima.from === 0 && statSync(log).size === 0, `${JSON.stringify(acima)} size=${statSync(log).size}`);
  writeFileSync(log, "x".repeat(LIMITE));
  const noLimite = sobe();
  check("log no limite é preservado, com o from no tamanho dele", noLimite.from === LIMITE && statSync(log).size === LIMITE, `${JSON.stringify(noLimite)} size=${statSync(log).size}`);
  const crescido = `${"x".repeat(LIMITE + 100)}\nERRO-ANTIGO\n`;
  writeFileSync(log, crescido);
  const boot = L.launchDetached(process.execPath, log, ["-e", "console.log('so-da-subida-nova')"]);
  for (const fim = Date.now() + 15000; !/so-da-subida-nova/.test(readFileSync(log, "utf8")) && Date.now() < fim; await new Promise((r) => setTimeout(r, 100)));
  check("log aparado: o que o filho escreve aparece e o antigo some", boot.from === 0 && readFileSync(log, "utf8").trim() === "so-da-subida-nova" && L.fimDoLog(log, TOKEN, boot.from) === "so-da-subida-nova", readFileSync(log, "utf8").slice(-80));
}

console.log("\n== o filho que perdeu a corrida e saiu: a espera segue uma janela curta pelo vencedor ==");
{
  const m = motor("perdeu-corrida", "process.exit(0);");
  const anuncio = join(m.engine.homeDir, "run", "daemon.json");
  const vencedor = setTimeout(() => { mkdirSync(join(m.engine.homeDir, "run"), { recursive: true }); writeFileSync(anuncio, JSON.stringify({ port: 4242, pid: process.pid })); }, 1500);
  const r = await L.lifecycle(m.engine, m.entry, { healthCheck: async (rt) => (rt.port ? { ok: true } : null), bootTimeoutMs: 20000 });
  clearTimeout(vencedor);
  check("o vencedor anuncia depois da saída do filho: o lifecycle o devolve", r.available === true && r.runtime?.port === 4242, JSON.stringify(r));
}

console.log("\n== o token anunciado e apagado antes da falha também é omitido ==");
{
  const m = motor("token-apagado", [
    'import { mkdirSync, writeFileSync, unlinkSync } from "node:fs";',
    'import { dirname } from "node:path";',
    `const f = ${JSON.stringify(join(RUN, "homes", "token-apagado", "run", "daemon.json"))};`,
    "mkdirSync(dirname(f), { recursive: true });",
    'writeFileSync(f, JSON.stringify({ shutdownToken: "tk-curto" }));',
    'console.log("token=tk-curto");',
    "setTimeout(() => { unlinkSync(f); process.exit(1); }, 1800);",
  ].join("\n"));
  const r = await L.lifecycle(m.engine, m.entry, { healthCheck: semSaude, bootTimeoutMs: 20000 });
  check("o motor anunciou, escreveu o token no log, apagou o anúncio e saiu: a razão não traz o token", r.available === false && /saiu ao subir/.test(r.reason) && /token=\[omitido\]/.test(r.reason) && !r.reason.includes("tk-curto"), JSON.stringify(r));
}

console.log("\n== motor vivo que não anuncia: vale o prazo ==");
{
  const m = motor("vivo-mudo", "console.log('ainda subindo');\nsetTimeout(() => process.exit(0), 4000);");
  const r = await L.lifecycle(m.engine, m.entry, { healthCheck: semSaude, bootTimeoutMs: 1200 });
  check("a razão diz o prazo, não a saída, e traz o fim do log", r.available === false && /não anunciou em 1200ms; fim de .*boot\.log: .*ainda subindo/.test(r.reason) && !/saiu ao subir/.test(r.reason), JSON.stringify(r));
}

console.log("\n== a subida que dá certo também grava o log ==");
{
  const m = motor("sobe", `console.log('motor-subiu-ok');\n${SOBE}`);
  const r = await L.lifecycle(m.engine, m.entry, { healthCheck: comSaude, bootTimeoutMs: 15000 });
  check("o daemon falso sobe e anuncia", r.available === true && r.runtime?.port > 0, JSON.stringify(r));
  check("boot.log traz a saída dele", existsSync(m.bootLog) && /motor-subiu-ok/.test(readFileSync(m.bootLog, "utf8")), m.bootLog);
  const s = await L.shutdown(m.engine, {});
  check("o daemon falso é desligado pelo shutdown declarado", s.ok === true && s.stopped === true, JSON.stringify(s));
}

console.log("\n== launchDetached e fimDoLog ==");
{
  check("lifecycle exporta launchDetached e o cliente reexporta a mesma função", typeof L.launchDetached === "function" && client.launchDetached === L.launchDetached);
  const log = join(RUN, "fim.log");
  writeFileSync(log, ["um", "dois", "tres", "quatro", "cinco", "seis", `segredo ${TOKEN}`].join("\n"));
  check("fimDoLog: as 5 últimas linhas numa só, com o token omitido", typeof L.fimDoLog === "function" && L.fimDoLog(log, TOKEN) === "tres | quatro | cinco | seis | segredo [omitido]", String(L.fimDoLog?.(log, TOKEN)));
  check("fimDoLog: arquivo ausente devolve texto vazio", L.fimDoLog?.(join(RUN, "nao-existe.log"), TOKEN) === "");
  const grande = join(RUN, "grande.log");
  writeFileSync(grande, `${"x".repeat(200000)}\nlinha-final-1\nlinha-final-2\n`);
  const original = fs.readFileSync, lidos = [];
  fs.readFileSync = (p, ...a) => { lidos.push(String(p)); return original(p, ...a); };
  syncBuiltinESMExports();
  const fimGrande = L.fimDoLog(grande, TOKEN, 0), fimDali = L.fimDoLog(grande, TOKEN, statSync(grande).size - 14);
  fs.readFileSync = original;
  syncBuiltinESMExports();
  check("fimDoLog: log grande lê só o fim, sem carregar o arquivo inteiro, e devolve as últimas linhas", !lidos.includes(grande) && fimGrande === "[omitido] | linha-final-1 | linha-final-2", `lidos=${lidos.includes(grande)} ${fimGrande}`);
  check("fimDoLog: com from perto do fim, lê dali em diante", fimDali === "linha-final-2", fimDali);
  const lerReal = fs.readSync, curto = (fd, b, ...a) => { const [o = 0, l = b.length - o, p = null] = a[0] !== null && typeof a[0] == "object" ? [a[0].offset, a[0].length, a[0].position] : a; return lerReal(fd, b, o, Math.min(l, 7), p); };
  fs.readSync = curto;
  syncBuiltinESMExports();
  const fimCurto = L.fimDoLog(log, TOKEN), fimCurtoGrande = L.fimDoLog(grande, TOKEN, 0);
  fs.readSync = lerReal;
  syncBuiltinESMExports();
  check("fimDoLog: leitura que devolve menos bytes que o pedido não deixa o fim cortado nem com bytes nulos", fimCurto === "tres | quatro | cinco | seis | segredo [omitido]" && fimCurtoGrande === "[omitido] | linha-final-1 | linha-final-2", JSON.stringify({ fimCurto, fimCurtoGrande }).slice(0, 200));
  const statReal = fs.statSync, encolheu = join(RUN, "encolheu.log");
  writeFileSync(encolheu, "um\ndois\n");
  fs.statSync = (p, ...a) => { const st = statReal(p, ...a); if (String(p) === encolheu) { st.size += 50; } return st; };
  syncBuiltinESMExports();
  const fimEncolhido = L.fimDoLog(encolheu, TOKEN);
  fs.statSync = statReal;
  syncBuiltinESMExports();
  check("fimDoLog: arquivo que encolhe entre o tamanho e a leitura não deixa bytes nulos", fimEncolhido === "um | dois", JSON.stringify(fimEncolhido));
}

console.log("\n== engine-kit log <motor> ==");
const vxk = await resolve("vxk", { allowNetwork: false, manifest: JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")) });
const bootLog = join(vxk.engine.homeDir, "run", "boot.log");
const MARCA = join(RUN, "fetch-chamado.txt");
const SEM_REDE = join(RUN, "sem-rede.mjs");
writeFileSync(SEM_REDE, `import { writeFileSync } from "node:fs";\nglobalThis.fetch = async (u) => { writeFileSync(${JSON.stringify(MARCA)}, String(u)); throw new Error("sem rede no teste"); };\n`);
const env = { ...process.env, HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME, ENGINE_KIT_NO_AUTO_UPDATE: "1", ENGINE_KIT_UPDATED_FROM: "teste", NODE_OPTIONS: `--import ${pathToFileURL(SEM_REDE).href}` };
const cli = (...a) => spawnSync(process.execPath, ["kit/cli.mjs", ...a], { cwd: new URL("..", import.meta.url), env, encoding: "utf8", windowsHide: true });
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
{
  const t = cli("log", "vxk");
  check("sem boot.log: exit 0 e diz com clareza que não há log (com o arquivo)", t.status === 0 && /SEM LOG/.test(t.stdout) && t.stdout.includes(bootLog), t.stdout + t.stderr);
  const j = json(cli("log", "vxk", "--json").stdout);
  check("sem boot.log, --json: ok, exists false e nenhuma linha", j?.ok === true && j.exists === false && j.name === "vxk" && j.file === bootLog && Array.isArray(j.lines) && j.lines.length === 0, JSON.stringify(j));
}
{
  mkdirSync(join(vxk.engine.homeDir, "run"), { recursive: true });
  writeFileSync(join(vxk.engine.homeDir, "run", "daemon.json"), JSON.stringify({ shutdownToken: TOKEN }));
  const linhas = Array.from({ length: 60 }, (_, i) => `linha-${String(i + 1).padStart(2, "0")}`);
  linhas[58] = `ERRO fatal token=${TOKEN} chave=${HEX}`;
  writeFileSync(bootLog, linhas.join("\r\n") + "\r\n");
  const antes = statSync(bootLog);
  const t = cli("log", "vxk");
  check("com boot.log: exit 0, o arquivo e o fim do log (a última linha entra, a primeira não)", t.status === 0 && t.stdout.includes(bootLog) && /linha-60/.test(t.stdout) && /ERRO fatal/.test(t.stdout) && !/linha-01\b/.test(t.stdout), t.stdout + t.stderr);
  check("o token do anúncio e a sequência longa não saem", !t.stdout.includes(TOKEN) && !t.stdout.includes(HEX) && /\[omitido\]/.test(t.stdout), t.stdout);
  const j = json(cli("log", "vxk", "--json").stdout);
  check("--json: exists true e as últimas 40 linhas, sem CR e sem segredo", j?.ok === true && j.exists === true && j.lines.length === 40 && j.lines.at(-1) === "linha-60" && j.lines[0] === "linha-21" && !JSON.stringify(j).includes(TOKEN) && !JSON.stringify(j).includes(HEX) && !j.lines.some((l) => l.includes("\r")), JSON.stringify(j));
  const depois = statSync(bootLog);
  check("só lê: o boot.log não mudou e nada foi à rede", antes.size === depois.size && antes.mtimeMs === depois.mtimeMs && !existsSync(MARCA));
}
{
  const grande = Array.from({ length: 12000 }, (_, i) => `grande-${String(i + 1).padStart(5, "0")} ${"x".repeat(20)}`);
  writeFileSync(bootLog, grande.join("\n") + "\n");
  const j = json(cli("log", "vxk", "--json").stdout);
  check("log grande: só o fim, 40 linhas inteiras", j?.ok === true && j.lines.length === 40 && j.lines.at(-1).startsWith("grande-12000") && j.lines[0].startsWith("grande-11961") && j.lines.every((l) => /^grande-\d{5} x{20}$/.test(l)), JSON.stringify(j?.lines?.slice(0, 2)));
  writeFileSync(bootLog, "");
  const v = json(cli("log", "vxk", "--json").stdout);
  check("log vazio: exists true e nenhuma linha", v?.ok === true && v.exists === true && v.lines.length === 0, JSON.stringify(v));
  rmSync(bootLog, { force: true });
}
{
  const fora = cli("log", "motor-que-nao-existe");
  check("motor fora do manifest: exit 1 com o motivo", fora.status === 1 && /não está no manifest/.test(fora.stderr), fora.stderr);
  const foraJ = json(cli("log", "motor-que-nao-existe", "--json").stdout);
  check("motor fora do manifest, --json: ok false com a razão", foraJ?.ok === false && /não está no manifest/.test(foraJ.reason));
  const sem = cli("log");
  check("sem o nome do motor: uso e exit 1", sem.status === 1 && /engine-kit log <motor>/.test(sem.stderr), sem.stderr.slice(0, 120));
  const ruim = cli("log", "vxk", "--registry-url", "http://x");
  check("flag que o verbo não tem é recusada", ruim.status === 1 && /--registry-url não vale/.test(ruim.stderr), ruim.stderr);
}

console.log("\n== uso, completion, README e backlog ==");
{
  const uso = cli("--help").stdout;
  check("o uso descreve o verbo", /engine-kit log <motor> \[--json\]/.test(uso), uso.slice(0, 80));
  const bash = cli("completion", "bash").stdout;
  const linhaLog = bash.split("\n").find((l) => /^\s+log\)/.test(l)) ?? "";
  check("o completion do log oferece os motores e --json", /\bvxk\b/.test(linhaLog) && /--json/.test(linhaLog), linhaLog);
  const leia = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  check("o README documenta o verbo", /npx engine-kit log <motor> \[--json\]/.test(leia("README.md")));
  check("o backlog registra a decisão construída de 2026-12-17", /Decidida e construída \(2026-12-17\): `engine-kit log <motor>/.test(leia("docs/BACKLOG.md")));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
