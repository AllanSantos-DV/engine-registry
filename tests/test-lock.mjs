// test-lock.mjs — `engine-kit lock [motor...]` e `engine-kit check --lock [arquivo]`: a trava de motores por projeto.
//
// O que precisa ser verdade:
//   • o lock leva nome, versão, sha256 do artefato da release e sha256 dos arquivos instalados, sem caminho nem máquina;
//   • o sha256 do artefato é o que o `ensure` conferiu na instalação (sem rede); sem esse registro, o artefato é baixado e conferido
//     por assinatura E versão: uma release antiga assinada no endereço da nova é recusada, sem gravar o lock;
//   • `check --lock` não usa rede e sai com 1 nomeando cada diferença.
import "./_tmp.mjs";
import "./_casa-isolada.mjs";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { criarRegistroFalso } from "./_registro-falso.mjs";

process.env.ENGINE_KIT_NO_NOTIFY = "1";
const RUN = mkdtempSync(join(tmpdir(), "lock-"));
const { registry, homeOf } = await criarRegistroFalso(RUN);
const { ensureCommand } = await import("../kit/ensure.mjs");
const { generateKeyPairHex, signBlob } = await import("../kit/index.mjs");
const { lockCommand, checkLockCommand, LOCK_FILE } = await import("../kit/lock.mjs");
const { verifyRoot } = await import("../kit/diagnose.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${cond ? "" : ` — ${detail}`}`); };
const ler = (f) => JSON.parse(readFileSync(f, "utf8"));
const projeto = () => mkdtempSync(join(RUN, "projeto-"));
const j = (r) => JSON.stringify(r).slice(0, 300);

const v1 = registry({ "lk-um": "1.0.0", "lk-dois": "2.0.0" });
for (const n of ["lk-um", "lk-dois"]) await ensureCommand(n, { ...v1.opts, log: () => {} });

let pedidos = [];
const rede = (troca = {}) => async (url) => {
  pedidos.push(url);
  const trocado = Object.entries(troca).find(([fim]) => url.endsWith(fim));
  if (trocado) return trocado[1] === 404 ? new Response("", { status: 404 }) : new Response(trocado[1]);
  try { return new Response(await v1.fetcher(url)); } catch { return new Response("", { status: 404 }); }
};
const baixar = (troca = {}) => async (url) => {
  pedidos.push(url);
  const trocado = Object.entries(troca).find(([fim]) => url.endsWith(fim));
  if (!trocado) return v1.fetcher(url);
  if (trocado[1] === 404) throw Error("HTTP 404");
  return Buffer.from(trocado[1]);
};
const avisos = [];
const travar = (nomes, dir, troca) => lockCommand(nomes, { bundled: v1.manifest, dir, buscar: rede(troca), fetcher: baixar(troca), avisar: (a) => avisos.push(a), log: () => {} });
const sha = (b) => createHash("sha256").update(b).digest("hex");
const conferir = (file) => checkLockCommand(file, { bundled: v1.manifest });

console.log("== lock: o que o ensure conferiu ==");
const semRede = projeto();
pedidos = [];
const direto = await travar([], semRede);
check("motores instalados pelo ensure travam sem rede, com o sha256 do artefato conferido", direto.ok && pedidos.length === 0 && direto.engines.every((e) => e.artifactSha256 === sha(v1.artefatos[e.name].tgz)), `${pedidos.join()} ${j(direto)}`);
rmSync(join(process.env.ENGINE_KIT_HOME, "artefatos"), { recursive: true, force: true });

console.log("\n== lock sem registro: artefato que não confere ==");
const antiga = registry({ "lk-um": "0.9.0" }).artefatos["lk-um"];
const outraChave = generateKeyPairHex();
for (const [caso, troca, motivo] of [
  ["assinatura de outra chave", { "lk-um.tgz.sig": signBlob(v1.artefatos["lk-um"].tgz, outraChave.privateKeyHex) }, /assinatura Ed25519 NÃO confere/],
  ["sidecar .sig ausente", { "lk-um.tgz.sig": 404 }, /404/],
  ["sha256 trocado", { "lk-um.tgz.sha256": `${"0".repeat(64)}  lk-um.tgz\n` }, /SHA256 mismatch/],
  ["release antiga assinada no endereço da nova", { "lk-um.tgz": antiga.tgz, "lk-um.tgz.sha256": antiga.sha256, "lk-um.tgz.sig": antiga.sig }, /0\.9\.0.*1\.0\.0/],
]) {
  const dir = projeto();
  const r = await travar(["lk-um"], dir, troca);
  check(`${caso}: recusa nomeando o motor e não grava o lock`, r.ok === false && /lk-um/.test(r.reason) && motivo.test(r.reason) && !existsSync(join(dir, LOCK_FILE)), j(r));
}

console.log("\n== lock ==");
const dir = projeto();
pedidos = [];
const r = await travar([], dir);
const file = join(dir, LOCK_FILE);
const doc = existsSync(file) ? ler(file) : {};
check("grava engine-kit.lock.json com os dois motores, baixando o que não tem registro", r.ok && r.file === file && doc.formato === 1 && doc.engines?.map((e) => `${e.name}@${e.version}`).join() === "lk-dois@2.0.0,lk-um@1.0.0", j(r));
check("artifactSha256 é o do artefato da release e filesSha256 é um sha256", doc.engines?.every((e) => e.artifactSha256 === sha(v1.artefatos[e.name].tgz) && /^[0-9a-f]{64}$/.test(e.filesSha256) && Object.keys(e).join() === "name,version,artifactSha256,filesSha256"), j(doc));
check("o lock não leva caminho nem nome da máquina", [RUN, homedir(), hostname()].every((s) => !JSON.stringify(doc).includes(JSON.stringify(s).slice(1, -1))), j(doc));
pedidos = [];
const deNovo = await travar([], dir);
check("cada download avisa início e conclusão, e a conclusão fica até ser dispensada", avisos.some((a) => a.evento === "inicio" && !a.fica) && avisos.some((a) => a.evento === "conclusao" && a.fica) && avisos.some((a) => a.evento === "falha" && a.fica), j(avisos.map((a) => a.evento)));
check("travar de novo usa o registro, sem rede, e dá o mesmo documento", deNovo.ok && pedidos.length === 0 && JSON.stringify(ler(file)) === JSON.stringify(doc), `${pedidos.join()} ${j(deNovo)}`);
const um = projeto();
const soUm = await travar(["lk-um"], um);
check("com nome, trava só o motor pedido", soUm.ok && ler(join(um, LOCK_FILE)).engines.map((e) => e.name).join() === "lk-um", j(soUm));
const sumido = await travar(["lk-um", "lk-nada"], projeto());
check("motor não instalado: recusa nomeando-o", sumido.ok === false && /lk-nada/.test(sumido.reason), j(sumido));
const semChave = { engines: v1.manifest.engines.map((e) => ({ ...e, install: { ...e.install, publicKey: undefined } })) };
const sk = await lockCommand(["lk-um"], { bundled: semChave, dir: projeto(), buscar: rede(), log: () => {} });
check("motor sem publicKey no manifest embarcado: recusa", sk.ok === false && /publicKey/.test(sk.reason), j(sk));

console.log("\n== instalação anterior ao registro de hashes ==");
const registroDe = join(homeOf("lk-dois"), "bin", ".engine-kit-files.json");
const hashesDoArtefato = JSON.parse(readFileSync(registroDe, "utf8"));
const trocadoEm = join(homeOf("lk-dois"), "bin", "lk-dois.mjs");
const original = readFileSync(trocadoEm);
rmSync(registroDe);
writeFileSync(trocadoEm, "// trocado");
const mexida = await travar(["lk-dois"], projeto());
check("sem registro e arquivo diferente do artefato assinado: recusa nomeando o arquivo e não grava registro", mexida.ok === false && /lk-dois\.mjs/.test(mexida.reason) && !existsSync(registroDe), j(mexida));
check("a recusa por divergência diz como reinstalar, não só para travar de novo", /engine-kit stop lk-dois/.test(mexida.reason) && /engine-kit ensure lk-dois/.test(mexida.reason), j(mexida));
writeFileSync(trocadoEm, original);
pedidos = [];
const adotada = await travar(["lk-dois"], projeto());
check("sem registro e arquivos iguais aos do artefato: baixa, trava e grava o registro do artefato", adotada.ok && pedidos.length > 0 && existsSync(registroDe) && j(ler(registroDe)) === j(hashesDoArtefato) && adotada.engines[0].filesSha256 === doc.engines.find((e) => e.name === "lk-dois").filesSha256, j(adotada));

console.log("\n== check --lock ==");
const ok = conferir(file);
check("instalação igual ao lock: ok, sem diferenças", ok.ok && ok.engines.length === 2 && ok.engines.every((e) => e.differences.length === 0), j(ok));
writeFileSync(join(homeOf("lk-um"), "bin", "cache-do-motor.tmp"), "x");
check("arquivo novo que o motor criou não conta", conferir(file).ok);
const alvo = join(homeOf("lk-um"), "bin", "lk-um.mjs");
writeFileSync(alvo, "// adulterado");
const adulterado = conferir(file);
const difs = (res, nome) => res.engines?.find((e) => e.name === nome)?.differences.join("; ") ?? "";
check("arquivo alterado: falha nomeando o motor e os arquivos", adulterado.ok === false && /arquivos instalados diferem/.test(difs(adulterado, "lk-um")) && difs(adulterado, "lk-dois") === "", j(adulterado));
const recusado = await travar(["lk-um"], projeto());
check("lock recusa instalação adulterada", recusado.ok === false && /lk-um\.mjs/.test(recusado.reason), j(recusado));
writeFileSync(alvo, "");

const forjado = join(projeto(), "forjado.lock.json");
writeFileSync(forjado, JSON.stringify({ formato: 1, engines: [{ ...doc.engines[1], version: "1.1.0" }, { ...doc.engines[0], name: "lk-fora" }] }));
const outro = conferir(forjado);
check("versão diferente e motor ausente: cada diferença é nomeada", outro.ok === false && /1\.0\.0.*1\.1\.0/.test(difs(outro, "lk-um")) && /não instalado/.test(difs(outro, "lk-fora")), j(outro));
for (const [caso, texto] of [["ilegível", "{ x"], ["sem motores", '{"formato":1,"engines":[]}'], ["sem sha256", '{"formato":1,"engines":[{"name":"lk-um","version":"1.0.0"}]}']]) {
  writeFileSync(forjado, texto);
  const res = conferir(forjado);
  check(`lock ${caso}: recusado`, res.ok === false && !!res.reason, j(res));
}
check("lock inexistente: recusado citando o arquivo", /nao-ha\.json/.test(conferir(join(RUN, "nao-ha.json")).reason ?? ""));

console.log("\n== cli ==");
const embutido = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8")).engines.find((e) => e.name === "embed-house");
const casa = embutido.home.replace(/^~/, homedir());
mkdirSync(join(casa, "bin"), { recursive: true });
writeFileSync(join(casa, "bin", "package.json"), JSON.stringify({ name: "embed-house", version: "9.9.9" }));
writeFileSync(join(casa, embutido.install.entry), "");
const CLI = fileURLToPath(new URL("../kit/cli.mjs", import.meta.url));
const cwd = projeto();
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: "utf8", windowsHide: true, env: { ...process.env, ENGINE_KIT_NO_NOTIFY: "1", ENGINE_KIT_UPDATED_FROM: "0.0.0" } });
const filesSha256 = sha(["bin/package.json", "bin/server.mjs"].map((f) => `${sha(readFileSync(join(casa, f)))}  ${f.slice(4)}\n`).join(""));
writeFileSync(join(cwd, LOCK_FILE), JSON.stringify({ formato: 1, engines: [{ name: "embed-house", version: "9.9.9", artifactSha256: "a".repeat(64), filesSha256 }] }));
const c1 = cli("check", "--lock");
check("cli: check --lock sem arquivo lê o engine-kit.lock.json da pasta e sai 0", c1.status === 0 && /embed-house/.test(c1.stdout), `${c1.status} ${c1.stdout} ${c1.stderr}`);
writeFileSync(join(casa, embutido.install.entry), "outro");
const c2 = cli("check", "--lock", LOCK_FILE, "--json");
check("cli: diferença sai 1 e o --json a nomeia", c2.status === 1 && /arquivos instalados diferem/.test(JSON.parse(c2.stdout || "{}").engines?.[0]?.differences?.[0] ?? ""), `${c2.status} ${c2.stdout} ${c2.stderr}`);
const c3 = cli("check", "--lock", "--rede");
check("cli: --lock não combina com --rede", c3.status === 1 && /--lock/.test(c3.stderr), `${c3.status} ${c3.stderr}`);
const c4 = cli("lock", "lk-nada");
check("cli: lock de motor não instalado sai 1 nomeando-o", c4.status === 1 && /FALHOU lock: .*lk-nada/.test(c4.stderr), `${c4.status} ${c4.stderr}`);
const semRedeCli = join(RUN, "sem-rede.mjs");
writeFileSync(semRedeCli, 'globalThis.fetch = async (u) => { process.stderr.write("REDE " + u + "\\n"); throw new Error("sem rede"); };');
const { ENGINE_KIT_UPDATED_FROM: _relancado, ...ambiente } = process.env;
const c5 = spawnSync(process.execPath, ["--import", pathToFileURL(semRedeCli).href, CLI, "check", "--lock"], { cwd, encoding: "utf8", windowsHide: true, env: { ...ambiente, ENGINE_KIT_NO_NOTIFY: "1", ENGINE_KIT_NO_AUTO_UPDATE: "1" } });
check("cli: check --lock não consulta a rede, nem pela versão do kit", /embed-house/.test(c5.stdout) && !/REDE/.test(c5.stderr), `${c5.status} ${c5.stdout} ${c5.stderr}`);

console.log(failures ? `\n== ${failures} falha(s) ==` : "\n== lock OK ==");
process.exitCode = failures ? 1 : 0;
