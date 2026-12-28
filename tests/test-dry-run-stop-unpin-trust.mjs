// test-dry-run-stop-unpin-trust.mjs — `--dry-run` em `stop <motor>`, `unpin <motor>|--todos` e `trust --restaurar`: o plano, sem desligar, soltar nem gravar.
//
// O que precisa ser verdade:
//   • stop: resolve o descritor como o stop de verdade, recusa pelas mesmas razões (kind=cli, sem shutdownPath, motor fora do manifest) e diz `desligaria`
//     quando há daemon vivo ou `nada vivo para desligar`; nunca pede o desligamento, nunca envia o token e não bate na porta de runtime órfão;
//   • unpin: lista quem seria solto e de qual versão (`was`), com os mesmos avisos do unpin de verdade, sem gravar o trust.json;
//   • trust --restaurar: valida a cópia .bak como o verbo de verdade (mesmas recusas), diz que motores restauraria e que arquivo trocaria, sem gravar;
//   • no CLI o plano sai em texto (PLANO <motor>: ...) e em --json; as combinações inválidas são recusadas em voz alta e o verbo sem a flag segue igual;
//   • FLAGS, o uso e o completion conhecem a flag; os verbos que não têm plano continuam recusando --dry-run.
// Hermético: HOME, ENGINE_KIT_HOME e LOCALAPPDATA isolados, registry de memória, daemon falso em 127.0.0.1, nenhum daemon real da máquina.
//
//   node tests/test-dry-run-stop-unpin-trust.mjs
import "./_tmp.mjs";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";

const RUN = mkdtempSync(join(tmpdir(), "ee-dsut-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, ENGINE_KIT_HOME: KIT_HOME, LOCALAPPDATA: join(RUN, "local") });
delete process.env.ENGINE_KIT_NO_AUTO_UPDATE;
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { RUNTIME, SOBE } = await import("./_daemon-falso.mjs");
const { stopCommand, unpinCommand, planoEm } = await import("../kit/ensure.mjs");
const { trustRestoreCommand } = await import("../kit/inspect.mjs");
const { homeOf, registry, preinstalar } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };
const json = (s) => { try { return JSON.parse(s); } catch { return null; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const vivoPid = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const lido = (f) => (existsSync(f) ? readFileSync(f, "utf8") : null);

const { shutdownPath: _semDesligar, ...RUNTIME_SEM_SHUTDOWN } = RUNTIME;
const reg = registry(
  { "s-vivo": "1.0.0", "s-parado": "1.0.0", "s-orfao": "1.0.0", "s-cli": "1.0.0", "s-sem-shutdown": "1.0.0", "s-protegido": "1.0.0", "s-travado": "1.0.0", "u-a": "1.0.0", "u-b": "1.0.0", "u-livre": "1.0.0", "u-x": "1.0.0", "u-y": "1.0.0" },
  { extra: { "s-vivo": { kind: "daemon", runtime: RUNTIME }, "s-parado": { kind: "daemon", runtime: RUNTIME }, "s-orfao": { kind: "daemon", runtime: RUNTIME }, "s-sem-shutdown": { kind: "daemon", runtime: RUNTIME_SEM_SHUTDOWN }, "s-protegido": { kind: "daemon", runtime: RUNTIME }, "s-travado": { kind: "daemon", runtime: RUNTIME } } },
);
{
  const x = reg.manifest.engines.find((e) => e.name === "u-x"), y = reg.manifest.engines.find((e) => e.name === "u-y");
  y.home = x.home; y.install.entry = x.install.entry;
}
const opts = { bundled: reg.manifest, manifest: reg.manifest };
for (const n of ["s-vivo", "s-parado", "s-orfao", "s-cli", "s-sem-shutdown", "s-protegido", "s-travado"]) { preinstalar(n, "1.0.0"); }
writeFileSync(join(homeOf("s-vivo"), "bin", "s-vivo.mjs"), SOBE);

const sobeDaemon = async (nome) => {
  const anuncio = join(homeOf(nome), "run", "daemon.json");
  rmSync(anuncio, { force: true });
  const proc = spawn(process.execPath, [join(homeOf(nome), "bin", `${nome}.mjs`)], { stdio: "ignore", windowsHide: true });
  process.on("exit", () => { try { process.kill(proc.pid); } catch { /* já saiu */ } });
  let a = null;
  for (let i = 0; i < 100 && !a; i++) { a = json(lido(anuncio) ?? ""); if (!a) { await sleep(50); } }
  return { proc, anuncio, pid: a.pid, texto: readFileSync(anuncio, "utf8"), port: a.port };
};
const responde = async (porta) => { try { return (await fetch(`http://127.0.0.1:${porta}/health`)).status === 200; } catch { return false; } };

console.log("== stop --dry-run ==");
{
  const d = await sobeDaemon("s-vivo");
  const plano = await stopCommand("s-vivo", { ...opts, dryRun: true });
  check("daemon vivo: plano desligar, com o pid", plano.ok === true && plano.dryRun === true && plano.plan === "desligar" && plano.pid === d.pid, JSON.stringify(plano));
  check("o texto do plano diz desligaria", /^desligaria/.test(planoEm(plano)), planoEm(plano));
  check("nunca leva o token do anúncio", !JSON.stringify(plano).includes("tok-"), JSON.stringify(plano));
  check("não desligou: o processo segue, responde o /health e o anúncio é o mesmo", vivoPid(d.pid) && await responde(d.port) && readFileSync(d.anuncio, "utf8") === d.texto);

  const real = await stopCommand("s-vivo", opts);
  for (let i = 0; i < 40 && vivoPid(d.pid); i++) { await sleep(100); }
  check("sem a flag o stop continua desligando de verdade", real.ok === true && real.stopped === true && real.dryRun === undefined && !vivoPid(d.pid), JSON.stringify(real));
  const depois = await stopCommand("s-vivo", { ...opts, dryRun: true });
  check("depois de desligado o plano diz que não há nada vivo (anúncio com pid morto)", depois.ok === true && depois.plan === "nada-vivo" && planoEm(depois) === "nada vivo para desligar", JSON.stringify(depois));

  writeFileSync(join(homeOf("s-protegido"), "bin", "s-protegido.mjs"), SOBE.replace("res.writeHead(200).end('ok'); return; }", "res.writeHead(401).end(); return; }"));
  const p = await sobeDaemon("s-protegido");
  const protegido = await stopCommand("s-protegido", { ...opts, dryRun: true });
  check("daemon com o /health protegido (401): o plano é desligar, com o pid, como o stop de verdade faz", protegido.ok === true && protegido.plan === "desligar" && protegido.pid === p.pid, JSON.stringify(protegido));
  const derrubado = await stopCommand("s-protegido", opts);
  check("e o stop de verdade desliga o daemon protegido", derrubado.ok === true && derrubado.stopped === true, JSON.stringify(derrubado));

  writeFileSync(join(homeOf("s-travado"), "bin", "s-travado.mjs"), SOBE.replace("res.writeHead(200).end('ok'); return; }", "return; }"));
  const t = await sobeDaemon("s-travado");
  const travado = await stopCommand("s-travado", { ...opts, dryRun: true });
  check("daemon travado (/health sem resposta): o plano é desligar e o processo segue", travado.plan === "desligar" && travado.pid === t.pid && vivoPid(t.pid), JSON.stringify(travado));
  const derrubadoTravado = await stopCommand("s-travado", opts);
  check("e o stop de verdade desliga o daemon travado", derrubadoTravado.ok === true && derrubadoTravado.stopped === true, JSON.stringify(derrubadoTravado));

  const parado = await stopCommand("s-parado", { ...opts, dryRun: true });
  check("motor parado (sem anúncio): nada vivo para desligar", parado.ok === true && parado.dryRun === true && parado.plan === "nada-vivo", JSON.stringify(parado));

  mkdirSync(join(homeOf("s-orfao"), "run"), { recursive: true });
  const morto = spawn(process.execPath, ["-e", ""], { windowsHide: true, stdio: "ignore" });
  await new Promise((r) => morto.on("close", r));
  let pedidos = 0;
  const alheio = createServer((_q, res) => { pedidos++; res.end("x"); });
  await new Promise((r) => alheio.listen(0, "127.0.0.1", r));
  writeFileSync(join(homeOf("s-orfao"), "run", "daemon.json"), JSON.stringify({ port: alheio.address().port, pid: morto.pid, shutdownToken: "segredo" }));
  const orfao = await stopCommand("s-orfao", { ...opts, dryRun: true });
  alheio.close();
  check("anúncio órfão (pid morto): nada vivo e nenhuma chamada à porta que pode ser de outro processo", orfao.ok === true && orfao.plan === "nada-vivo" && pedidos === 0, `${JSON.stringify(orfao)} pedidos=${pedidos}`);

  let posts = 0;
  const estranho = createServer((q, res) => { if (q.method === "POST") posts++; res.writeHead(404).end(); });
  await new Promise((r) => estranho.listen(0, "127.0.0.1", r));
  writeFileSync(join(homeOf("s-orfao"), "run", "daemon.json"), JSON.stringify({ port: estranho.address().port, pid: process.pid, shutdownToken: "segredo" }));
  const secoAlheio = await stopCommand("s-orfao", { ...opts, dryRun: true });
  const realAlheio = await stopCommand("s-orfao", opts);
  estranho.close();
  rmSync(join(homeOf("s-orfao"), "run", "daemon.json"));
  check("outro listener na porta (404): o plano recusa com a razão do stop de verdade, sem POST", secoAlheio.ok === false && secoAlheio.reason === realAlheio.reason && /HTTP 404/.test(secoAlheio.reason) && posts === 0, `${JSON.stringify(secoAlheio)} | ${JSON.stringify(realAlheio)} posts=${posts}`);

  for (const [nome, re] of [["s-cli", /não declara shutdownPath/], ["s-sem-shutdown", /não declara shutdownPath/], ["nao-existe", /não está no manifest/]]) {
    const seco = await stopCommand(nome, { ...opts, dryRun: true });
    const verdade = await stopCommand(nome, opts);
    check(`recusa de ${nome}: a razão é a do stop de verdade`, seco.ok === false && verdade.ok === false && seco.reason === verdade.reason && re.test(seco.reason), `${seco.reason} | ${verdade.reason}`);
  }
  check("kind=cli explica que não há processo; o daemon sem shutdownPath diz que o kit não sabe desligá-lo", /kind=cli, roda por evento/.test((await stopCommand("s-cli", { ...opts, dryRun: true })).reason) && /o kit não sabe desligá-lo/.test((await stopCommand("s-sem-shutdown", { ...opts, dryRun: true })).reason));
  check("motor fora do manifest manda atualizar o kit", /engine-kit@latest stop nao-existe/.test((await stopCommand("nao-existe", { ...opts, dryRun: true })).reason));
}

console.log("\n== unpin --dry-run (a função) ==");
const TRUST = join(KIT_HOME, "trust.json");
{
  writeFileSync(TRUST, JSON.stringify({ "u-a": { publicKey: "aa", pin: "1.2.3" }, "u-b": { pin: "2.0.0" }, "u-livre": { publicKey: "bb" } }, null, 2));
  const antes = readFileSync(TRUST, "utf8");
  const a = unpinCommand("u-a", { ...opts, dryRun: true });
  check("fixado: plano soltar, com a versão que estava fixada (was)", a.ok === true && a.dryRun === true && a.plan === "soltar" && a.was === "1.2.3" && planoEm(a) === "soltaria o pin v1.2.3", JSON.stringify(a));
  const livre = unpinCommand("u-livre", { ...opts, dryRun: true });
  check("sem pin: nada a soltar (was null)", livre.ok === true && livre.plan === "sem-pin" && livre.was === null && /nada a soltar/.test(planoEm(livre)), JSON.stringify(livre));
  check("o trust.json ficou byte a byte igual e nenhum .bak ou .lock apareceu", readFileSync(TRUST, "utf8") === antes && !existsSync(`${TRUST}.bak`) && !existsSync(`${TRUST}.lock`));
  const real = unpinCommand("u-a", opts);
  check("sem a flag o unpin solta de verdade e devolve o mesmo was", real.ok === true && real.was === "1.2.3" && real.dryRun === undefined && !JSON.parse(readFileSync(TRUST, "utf8"))["u-a"].pin);

  writeFileSync(TRUST, JSON.stringify({ "u-x": { pin: "1.0.0" }, "u-y": { pin: "1.0.0" } }));
  const comIrmao = unpinCommand("u-x", { ...opts, dryRun: true });
  const comIrmaoReal = unpinCommand("u-x", opts);
  check("o pin continua por quem divide a instalação: o plano traz o mesmo aviso do unpin de verdade", comIrmao.ok && comIrmao.warns?.length === 1 && /continua fixado em v1\.0\.0 por u-y/.test(comIrmao.warns[0]) && JSON.stringify(comIrmao.warns) === JSON.stringify(comIrmaoReal.warns), JSON.stringify([comIrmao, comIrmaoReal]));
  writeFileSync(TRUST, JSON.stringify({ "u-x": { pin: "1.0.0" } }));
  const sozinho = unpinCommand("u-x", { ...opts, dryRun: true });
  check("o próprio pin não conta como o pin que continua: sem aviso quando o irmão não está fixado", sozinho.ok && sozinho.plan === "soltar" && sozinho.warns === undefined, JSON.stringify(sozinho));

  writeFileSync(TRUST, "{ ilegível");
  const seco = unpinCommand("u-a", { ...opts, dryRun: true }), verdade = unpinCommand("u-a", opts);
  check("trust.json ilegível: recusa com a razão do unpin de verdade, sem gravar", seco.ok === false && seco.reason === verdade.reason && /ilegível/.test(seco.reason) && readFileSync(TRUST, "utf8") === "{ ilegível", JSON.stringify(seco));
  rmSync(TRUST, { force: true });
}

console.log("\n== trust --restaurar --dry-run (a função) ==");
{
  const bak = `${TRUST}.bak`;
  const bom = { alfa: { publicKey: "aa".repeat(32) }, beta: { publicKey: "bb".repeat(32) } };
  const iguais = (nome, dica) => {
    const seco = trustRestoreCommand({ dryRun: true }), verdade = trustRestoreCommand();
    check(`${nome}: recusa com a razão do verbo de verdade`, seco.ok === false && verdade.ok === false && seco.reason === verdade.reason && dica.test(seco.reason), JSON.stringify([seco, verdade]));
  };
  iguais("sem trust.json", /nada a restaurar/);
  check("a recusa sem arquivo não criou nada", !existsSync(TRUST) && !existsSync(`${TRUST}.tmp`));
  writeFileSync(TRUST, JSON.stringify({ alfa: {} })); writeFileSync(bak, JSON.stringify(bom));
  iguais("principal legível", /nada a restaurar/);
  writeFileSync(TRUST, "{ quebrado"); writeFileSync(bak, "também quebrado");
  iguais("principal e .bak ilegíveis", /ilegível/);
  writeFileSync(bak, "[1,2]");
  iguais(".bak que não é objeto", /não é um objeto/);
  rmSync(bak);
  iguais(".bak ausente", /ausente ou ilegível/);
  writeFileSync(bak, JSON.stringify(bom));
  const plano = trustRestoreCommand({ dryRun: true });
  check("principal ilegível e .bak válido: plano restaurar, com o arquivo, a cópia e os motores", plano.ok === true && plano.dryRun === true && plano.plan === "restaurar" && plano.file === TRUST && plano.backup === bak && plano.restored.join() === "alfa,beta", JSON.stringify(plano));
  check("nada foi gravado: o principal segue ilegível, sem .tmp", readFileSync(TRUST, "utf8") === "{ quebrado" && !existsSync(`${TRUST}.tmp`));
  const real = trustRestoreCommand();
  check("sem a flag restaura de verdade e entrega o que o plano disse", real.ok === true && real.file === plano.file && real.restored.join() === plano.restored.join() && readFileSync(TRUST, "utf8") === JSON.stringify(bom), JSON.stringify(real));
  rmSync(TRUST, { force: true }); rmSync(bak, { force: true });
}

const { cli } = await criarCliOffline(RUN, { manifest: reg.manifest, artefatos: reg.artefatos, kitHome: KIT_HOME, env: { LOOPBACK_REAL: "1", LOCALAPPDATA: join(RUN, "local") } });

console.log("\n== stop --dry-run pelo CLI ==");
{
  const d = await sobeDaemon("s-vivo");
  const t = cli("stop", "s-vivo", "--dry-run");
  check("texto: PLANO <motor>: desligaria, exit 0", t.status === 0 && /^PLANO s-vivo: desligaria/.test(t.stdout), t.stdout + t.stderr);
  const j = cli("stop", "s-vivo", "--dry-run", "--json");
  const p = json(j.stdout);
  check("--json: state PLANO, plan desligar, no formato das linhas do doctor, sem token", j.status === 0 && p?.ok === true && p.state === "PLANO" && p.plan === "desligar" && p.name === "s-vivo" && Array.isArray(p.warns) && /desligaria/.test(p.detail) && !j.stdout.includes("tok-"), j.stdout + j.stderr);
  check("o daemon segue vivo e o anúncio não mudou", vivoPid(d.pid) && await responde(d.port) && readFileSync(d.anuncio, "utf8") === d.texto);
  const parado = cli("stop", "s-parado", "--dry-run");
  check("motor parado: PLANO nada vivo para desligar, exit 0", parado.status === 0 && /^PLANO s-parado: nada vivo para desligar/.test(parado.stdout), parado.stdout + parado.stderr);
  const cliRecusa = cli("stop", "s-cli", "--dry-run");
  check("recusa pelo CLI: FALHOU, exit 1, a razão do stop", cliRecusa.status === 1 && /^FALHOU s-cli: .*não declara shutdownPath/m.test(cliRecusa.stderr) && cliRecusa.stdout === "", cliRecusa.stdout + cliRecusa.stderr);
  const rj = json(cli("stop", "s-cli", "--dry-run", "--json").stdout);
  check("recusa em --json: a linha de erro de sempre", rj?.ok === false && rj.state === "ERRO" && /não declara shutdownPath/.test(rj.detail));
  const fora = cli("stop", "nao-existe", "--dry-run");
  check("motor fora do manifest: exit 1 e manda atualizar o kit", fora.status === 1 && /não está no manifest/.test(fora.stderr), fora.stderr);
  check("nada foi desligado por nenhuma dessas chamadas", vivoPid(d.pid) && await responde(d.port));
  const real = cli("stop", "s-vivo");
  for (let i = 0; i < 40 && vivoPid(d.pid); i++) { await sleep(100); }
  check("sem a flag o stop pelo CLI continua desligando", real.status === 0 && /^OK s-vivo desligado/m.test(real.stdout) && !vivoPid(d.pid), real.stdout + real.stderr);
  const realParado = cli("stop", "s-parado");
  check("sem a flag, motor parado segue dizendo OK nada vivo", realParado.status === 0 && /^OK s-parado: nada vivo para desligar/m.test(realParado.stdout), realParado.stdout + realParado.stderr);
}

console.log("\n== unpin --dry-run pelo CLI ==");
{
  const grava = (o) => writeFileSync(TRUST, JSON.stringify(o, null, 2));
  grava({ "u-a": { publicKey: "aa", pin: "1.2.3" }, "u-b": { pin: "2.0.0" }, "u-livre": { publicKey: "bb" } });
  const antes = readFileSync(TRUST, "utf8");
  const um = cli("unpin", "u-a", "--dry-run");
  check("unpin <motor> --dry-run: PLANO soltaria o pin, exit 0", um.status === 0 && /^PLANO u-a: soltaria o pin v1\.2\.3/m.test(um.stdout), um.stdout + um.stderr);
  const livre = cli("unpin", "u-livre", "--dry-run");
  check("sem pin: PLANO nada a soltar", livre.status === 0 && /^PLANO u-livre: nada a soltar/m.test(livre.stdout), livre.stdout + livre.stderr);
  const todos = cli("unpin", "--todos", "--dry-run");
  check("--todos --dry-run: uma linha PLANO por motor fixado e só por eles", todos.status === 0 && /^PLANO u-a: soltaria o pin v1\.2\.3/m.test(todos.stdout) && /^PLANO u-b: soltaria o pin v2\.0\.0/m.test(todos.stdout) && !/u-livre/.test(todos.stdout), todos.stdout + todos.stderr);
  const jt = json(cli("unpin", "--todos", "--dry-run", "--json").stdout);
  check("--todos --dry-run --json: { ok, engines } com state PLANO, plan e was", jt?.ok === true && jt.engines.map((e) => `${e.name}:${e.state}:${e.plan}:${e.was}`).join() === "u-a:PLANO:soltar:1.2.3,u-b:PLANO:soltar:2.0.0", JSON.stringify(jt));
  const ju = json(cli("unpin", "u-a", "--dry-run", "--json").stdout);
  check("unpin <motor> --dry-run --json: o objeto do motor, sem envelope", ju?.name === "u-a" && ju.state === "PLANO" && ju.plan === "soltar" && ju.was === "1.2.3" && ju.engines === undefined, JSON.stringify(ju));
  check("nenhum desses planos gravou: trust.json igual, sem .bak", readFileSync(TRUST, "utf8") === antes && !existsSync(`${TRUST}.bak`));

  const real = cli("unpin", "--todos");
  check("sem a flag o unpin --todos solta de verdade, como antes", real.status === 0 && /^OK u-a solto \(estava fixado em v1\.2\.3\)/m.test(real.stdout) && /^OK u-b solto/m.test(real.stdout) && !JSON.parse(readFileSync(TRUST, "utf8"))["u-a"].pin, real.stdout + real.stderr);
  const vazio = cli("unpin", "--todos", "--dry-run");
  check("nenhum motor fixado: a mesma frase de sempre, exit 0", vazio.status === 0 && /nenhum motor fixado/.test(vazio.stdout), vazio.stdout + vazio.stderr);
  const vj = json(cli("unpin", "--todos", "--dry-run", "--json").stdout);
  check("nenhum fixado em --json: { ok:true, engines: [] }", vj?.ok === true && vj.engines.length === 0, JSON.stringify(vj));

  writeFileSync(TRUST, "{ isso não é json");
  const ruim = cli("unpin", "--todos", "--dry-run");
  check("trust.json ilegível: exit 1, a causa no erro padrão e o arquivo intacto", ruim.status === 1 && /FALHOU unpin --todos:.*ilegível/.test(ruim.stderr) && readFileSync(TRUST, "utf8") === "{ isso não é json", ruim.stdout + ruim.stderr);
  const ruimUm = cli("unpin", "u-a", "--dry-run", "--json");
  check("trust.json ilegível em --json: a linha de erro, exit 1", ruimUm.status === 1 && json(ruimUm.stdout)?.ok === false && json(ruimUm.stdout).state === "ERRO", ruimUm.stdout + ruimUm.stderr);
  rmSync(TRUST, { force: true });

  const recusa = (nome, args, re) => { const r = cli(...args); check(`${nome}: recusado, exit 1, nada no stdout`, r.status === 1 && re.test(r.stderr) && r.stdout === "", r.stdout + r.stderr); };
  recusa("unpin --json sem --dry-run", ["unpin", "u-a", "--json"], /--json não vale para `unpin` sem --dry-run/);
  recusa("--todos junto de um nome, com --dry-run", ["unpin", "u-a", "--todos", "--dry-run"], /--todos não combina com nomes de motores/);
  recusa("--todos antes de um nome, com --dry-run", ["unpin", "--todos", "u-a", "--dry-run"], /--todos não combina com nomes de motores/);
  recusa("--todos com outra opção que não seja --dry-run nem --json", ["unpin", "--todos", "--version", "1.0.0"], /--todos não combina/);
  recusa("--todos no pin segue recusado", ["pin", "--todos", "--dry-run"], /--todos só vale para `engine-kit unpin --todos`/);
  const msg = cli("unpin", "u-a", "--todos").stderr;
  check("a mensagem da recusa do --todos cita o --dry-run que combina", /--dry-run/.test(msg), msg);
}

console.log("\n== trust --restaurar --dry-run pelo CLI ==");
{
  const bak = `${TRUST}.bak`;
  const bom = { alfa: { publicKey: "aa".repeat(32) }, beta: { publicKey: "bb".repeat(32) } };
  writeFileSync(TRUST, "{ quebrado"); writeFileSync(bak, JSON.stringify(bom));
  const t = cli("trust", "--restaurar", "--dry-run");
  check("texto: PLANO trust: restauraria o arquivo a partir do .bak, com os motores, exit 0", t.status === 0 && t.stdout.startsWith(`PLANO trust: restauraria ${TRUST} a partir de ${bak} (motores: alfa, beta)`), t.stdout + t.stderr);
  const j = cli("trust", "--restaurar", "--dry-run", "--json");
  const p = json(j.stdout);
  check("--json: { ok, dryRun, plan, file, backup, restored }", j.status === 0 && p?.ok === true && p.dryRun === true && p.plan === "restaurar" && p.file === TRUST && p.backup === bak && p.restored.join() === "alfa,beta", j.stdout + j.stderr);
  check("o plano não gravou: o principal segue ilegível, sem .tmp", readFileSync(TRUST, "utf8") === "{ quebrado" && !existsSync(`${TRUST}.tmp`));

  writeFileSync(bak, "[1]");
  const mau = cli("trust", "--restaurar", "--dry-run");
  check("cópia ilegível: FALHOU trust --restaurar, exit 1, a razão do verbo", mau.status === 1 && /^FALHOU trust --restaurar: .*não é um objeto/m.test(mau.stderr) && mau.stdout === "", mau.stdout + mau.stderr);
  const mauJson = cli("trust", "--restaurar", "--dry-run", "--json");
  check("cópia ilegível em --json: { ok:false, reason }, exit 1", mauJson.status === 1 && json(mauJson.stdout)?.ok === false && /não é um objeto/.test(json(mauJson.stdout).reason), mauJson.stdout + mauJson.stderr);
  writeFileSync(TRUST, JSON.stringify({ alfa: {} }));
  const legivel = cli("trust", "--restaurar", "--dry-run");
  check("principal legível: recusa, nada a restaurar", legivel.status === 1 && /nada a restaurar/.test(legivel.stderr), legivel.stderr);
  rmSync(TRUST, { force: true });
  const ausente = cli("trust", "--restaurar", "--dry-run");
  check("principal ausente: recusa e não cria nada", ausente.status === 1 && /nada a restaurar/.test(ausente.stderr) && !existsSync(TRUST), ausente.stderr);

  writeFileSync(TRUST, "{ quebrado"); writeFileSync(bak, JSON.stringify(bom));
  const recusa = (nome, args, re) => { const r = cli(...args); check(`${nome}: recusado, exit 1`, r.status === 1 && re.test(r.stderr) && !/^PLANO/m.test(r.stdout), r.stdout + r.stderr); };
  recusa("--dry-run sem --restaurar", ["trust", "--dry-run"], /--dry-run no trust só vale com --restaurar/);
  recusa("--restaurar com um motor", ["trust", "alfa", "--restaurar", "--dry-run"], /--restaurar não combina com um motor/);
  recusa("--restaurar --json sem --dry-run", ["trust", "--restaurar", "--json"], /--json só vale com --dry-run/);
  check("as recusas não gravaram", readFileSync(TRUST, "utf8") === "{ quebrado");
  const real = cli("trust", "--restaurar");
  check("sem a flag o trust --restaurar restaura de verdade, como antes", real.status === 0 && /^trust\.json restaurado de .*\.bak \(motores: alfa, beta\)/m.test(real.stdout) && readFileSync(TRUST, "utf8") === JSON.stringify(bom), real.stdout + real.stderr);
}

console.log("\n== FLAGS, uso e verbos sem plano ==");
{
  const fonte = readFileSync(new URL("../kit/cli.mjs", import.meta.url), "utf8");
  const FLAGS = Object.fromEntries([...fonte.match(/const FLAGS = \{([\s\S]*?)\n\};/)[1].matchAll(/^\s+(\w+): \[(.*)\],?$/gm)].map((m) => [m[1], [...m[2].matchAll(/"([^"]+)"/g)].map((f) => f[1])]));
  check("FLAGS de stop, unpin, trust e doctor aceitam --dry-run", ["stop", "unpin", "trust", "doctor"].every((v) => FLAGS[v]?.includes("--dry-run")), JSON.stringify(FLAGS));
  const uso = cli("--help").stdout;
  check("o uso documenta stop, unpin e trust --restaurar com --dry-run", /stop <motor> --dry-run/.test(uso) && /unpin <motor> --dry-run/.test(uso) && /unpin --todos --dry-run/.test(uso) && /trust --restaurar --dry-run/.test(uso), uso.slice(0, 200));
  const lista = cli("list", "--dry-run");
  check("os verbos sem plano seguem recusando --dry-run", lista.status === 1 && /--dry-run não vale para `list`/.test(lista.stderr), lista.stderr);
  const compl = cli("completion", "bash").stdout;
  check("o completion oferece --dry-run nos verbos novos", /stop\) words="[^"]*--dry-run/.test(compl) && /unpin\) words="[^"]*--dry-run/.test(compl) && /trust\) words="[^"]*--dry-run/.test(compl), compl.slice(0, 300));
}

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
