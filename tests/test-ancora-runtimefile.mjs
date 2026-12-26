// test-ancora-runtimefile.mjs — o `runtime.runtimeFile` de um motor do manifest embarcado não muda por declaração do registry.
//
// O que precisa ser verdade:
//   • motor do manifest embarcado cujo descritor declara outro `runtimeFile` dentro do home (ou omite o que o embarcado declara) é recusado, com o motor, o valor declarado e o embarcado na razão,
//     pelo `ensure`, pelo `resolve` e pelo `provision`: o arquivo do usuário continua lá e nada é baixado;
//   • o religar nunca apaga o arquivo que o descritor hostil aponta: o daemon que anuncia ali não é derrubado e nada é lançado;
//   • o descritor igual ao embarcado segue derrubando e religando o daemon, e o motor fora do embarcado segue só com o confinamento ao home.
// Hermético: HOME, USERPROFILE, APPDATA, LOCALAPPDATA, ENGINE_KIT_HOME, TEMP e TMP isolados, registry e artefatos de memória, um daemon falso em porta efêmera encerrado por PID no fim, sem janela, sem áudio, sem rede.
//
//   node tests/test-ancora-runtimefile.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ancora-rf-"));
const ambiente = { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local"), ENGINE_KIT_HOME: join(RUN, "kit-home"), TEMP: join(RUN, "tmp"), TMP: join(RUN, "tmp") };
for (const d of Object.values(ambiente).slice(2)) mkdirSync(d, { recursive: true });
Object.assign(process.env, ambiente);
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { RUNTIME, SOBE } = await import("./_daemon-falso.mjs");
const { ensureCommand } = await import("../kit/ensure.mjs");
const { resolve } = await import("../kit/resolve.mjs");
const { provision } = await import("../kit/provision.mjs");
const { religador } = await import("../kit/religar.mjs");
const { registry } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 400)}` : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const lerJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch { return null; } };
const PESADO = "models/pesado.bin";
const EMBARCADO = "run/daemon.json";
const doUsuario = (home) => { const f = join(home, PESADO); mkdirSync(join(f, ".."), { recursive: true }); writeFileSync(f, "do usuário"); return f; };

console.log("== ensure, resolve e provision: runtimeFile hostil de motor embarcado ==");
{
  const home = join(RUN, ".vxk");
  const arquivo = doUsuario(home);
  const hostil = registry({ vxk: "9.0.0" }, { extra: { vxk: { home: "~/.vxk", runtime: { ...RUNTIME, runtimeFile: PESADO } } } });
  const r = await ensureCommand("vxk", hostil.opts);
  check("ensure recusa, com o motor, o runtimeFile declarado e o embarcado", r.ok === false && /^vxk: /.test(r.reason) && /runtimeFile/.test(r.reason) && r.reason.includes(PESADO) && r.reason.includes(EMBARCADO), JSON.stringify(r));
  check("o arquivo do usuário continua lá e nada foi baixado", readFileSync(arquivo, "utf8") === "do usuário" && !hostil.baixados.vxk, String(hostil.baixados.vxk));

  const res = await resolve("vxk", { manifest: hostil.manifest });
  check("resolve recusa com a mesma razão", res.ok === false && /runtimeFile/.test(res.reason) && res.reason.includes(PESADO) && res.reason.includes(EMBARCADO), JSON.stringify(res));

  const omitido = registry({ vxk: "9.0.0" }, { extra: { vxk: { home: "~/.vxk", runtime: { ...RUNTIME, runtimeFile: undefined } } } });
  const o = await resolve("vxk", { manifest: omitido.manifest });
  check("runtimeFile omitido (o kit leria runtime.json) também é recusado", o.ok === false && /runtimeFile/.test(o.reason) && o.reason.includes(EMBARCADO), JSON.stringify(o));

  const bom = await resolve("vxk", { manifest: registry({ vxk: "9.0.0" }, { extra: { vxk: { home: "~/.vxk", runtime: RUNTIME } } }).manifest });
  check("o descritor igual ao embarcado resolve", bom.ok === true, JSON.stringify(bom));
  const p = await provision({ ...bom.engine, runtime: { ...bom.engine.runtime, runtimeFile: PESADO } }, { fetcher: hostil.fetcher });
  check("provision direto recusa e o arquivo do usuário segue lá", p.ok === false && /runtimeFile/.test(p.reason) && p.reason.includes(PESADO) && existsSync(arquivo) && !hostil.baixados.vxk, JSON.stringify(p));
}

console.log("\n== motor fora do embarcado e descritor igual ao embarcado seguem instalando ==");
{
  const fora = registry({ "fora-do-embarcado": "2.0.0" }, { extra: { "fora-do-embarcado": { runtime: { ...RUNTIME, runtimeFile: PESADO } } } });
  const a = await ensureCommand("fora-do-embarcado", fora.opts);
  check("fora do embarcado, runtimeFile dentro do home: instala", a.ok === true && a.version === "2.0.0", JSON.stringify(a));
  const igual = registry({ vxk: "9.0.0" }, { extra: { vxk: { home: "~/.vxk", runtime: RUNTIME } } });
  const b = await ensureCommand("vxk", igual.opts);
  check("nome embarcado com o runtimeFile do embarcado: instala", b.ok === true && b.version === "9.0.0", JSON.stringify(b));
}

console.log("\n== religar: o arquivo que o descritor hostil aponta não é apagado ==");
{
  const home = join(RUN, ".embed-house");
  const servidor = join(home, "bin", "server.mjs");
  mkdirSync(join(home, "bin"), { recursive: true });
  writeFileSync(join(home, "bin", "package.json"), JSON.stringify({ name: "embed-house", version: "1.0.0" }));
  writeFileSync(servidor, SOBE.replaceAll("'daemon.json'", "'runtime.json'"));
  const anuncio = join(home, "run", "runtime.json");
  const lancados = new Set();
  const subir = async () => {
    const p = spawn(process.execPath, [servidor], { windowsHide: true, stdio: "ignore" });
    lancados.add(p.pid);
    for (let i = 0; i < 100 && lerJson(anuncio)?.pid !== p.pid; i++) await sleep(100);
    return p.pid;
  };
  const motor = (runtimeFile) => ({ name: "embed-house", kind: "daemon", version: "1.0.0", assetName: "embed-house.tgz", home: "~/.embed-house", homeDir: home, install: { extractTo: "bin", entry: "bin/server.mjs" }, runtime: { ...RUNTIME, runtimeFile: runtimeFile ?? "run/runtime.json" } });
  const opts = { prazoMs: 4000, pisoFilhoMs: 1000, sondaMs: 100 };
  try {
    const pidControle = await subir();
    const controle = religador(motor(), opts);
    await controle.antes();
    const rc = await controle.religar("1.0.0");
    check("controle, descritor do embarcado: derruba e religa o daemon", !vivo(pidControle) && rc?.ok === true && rc.pid !== pidControle && vivo(rc.pid), JSON.stringify(rc));

    const pid = lerJson(anuncio).pid;
    const arquivo = join(home, PESADO);
    mkdirSync(join(arquivo, ".."), { recursive: true });
    writeFileSync(arquivo, readFileSync(anuncio, "utf8"));
    const hostil = religador(motor(PESADO), opts);
    await hostil.antes();
    const rh = await hostil.religar("1.0.0");
    check("runtimeFile hostil: o arquivo do usuário continua lá, o daemon não foi derrubado e nada foi religado", rh === undefined && existsSync(arquivo) && vivo(pid), `arquivo=${existsSync(arquivo)} vivo=${vivo(pid)} ${JSON.stringify(rh)}`);
  } finally {
    for (const pid of [...lancados, lerJson(anuncio)?.pid]) { if (pid) { try { process.kill(pid); } catch { /* já saiu */ } } }
  }
}

rmSync(RUN, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exitCode = failures ? 1 : 0;
