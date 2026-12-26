// test-descritor-confinado.mjs — o descritor do registry não leva o kit para fora do home nem o token para outro destino.
//
// O que precisa ser verdade:
//   • `shutdownPath`, `updatePath` e `healthPath` só valem como caminho do servidor local (começa com "/", sem "@", espaço nem "\"):
//     um valor que muda o host ou a porta é recusado com a razão, e o token do anúncio não sai da máquina nem vai a outra porta;
//   • `extractTo`, `entry` e `runtimeFile` que escapam do home (ou `extractTo` igual ao próprio home) são recusados pelo `resolve`, pelo
//     `provision` (antes de qualquer rename ou rmTree) e pelo `lifecycle` (que não lança o executável de fora), sem tocar o que há fora;
//     o `discover` não lê o anúncio de outro motor por um `runtimeFile` que sobe do home; o motor self-managed também não escapa por `extractTo`;
//   • o `home` do descritor fica dentro do home do usuário (nunca o próprio home dele, nunca relativo), e isso vale também no `provision`, no `lifecycle` e no `shutdown`, não só no `resolve`;
//     o `home` igual à pasta de estado do kit (a do trust.json) é recusado com a razão, e o trust.json fica intacto; descritor sem `homeDir` vira recusa, nunca TypeError;
//   • `healthPath: null` vale como ausente no `discover` (sonda /health, não "null") e `updatePath` sem `runtimeFile` não faz o `update` lançar;
//   • `entry` e `runtimeFile` vazios ou iguais ao próprio home são recusados; o `runtimeFile` que é o `entry` ou fica dentro da pasta do artefato (que o swap troca) também, salvo a pasta quando ela é o próprio home (self-managed);
//   • nome reservado de dispositivo do Windows (NUL, CON, COM1...) e `:` em `extractTo`, `entry` e `runtimeFile` são recusados;
//   • `runtime: null` e caminho do servidor nulo (`shutdownPath: null`) valem como ausentes: o `resolve` não lança;
//   • valor que não é texto (`entry: 0`, `extractTo` numérico, `home` numérico) vira recusa com a razão, nunca TypeError;
//   • `extractTo`, `entry` e `runtimeFile` com barra final ou com segmento que termina em espaço ou ponto (que o Windows lê como outro nome, `.. ` como o pai) são recusados; `.` e `..` como segmento seguem valendo;
//   • `shutdownPath`, `updatePath` e `healthPath` que começam com `//` são recusados como os demais;
//   • o `ensureHome` do cliente compartilhado não lança o executável de um descritor assim;
//   • `entry` fora da pasta do artefato (`extractTo`) é recusado, salvo no motor self-managed, que o kit não instala;
//   • o `provision` não troca nem apaga uma pasta existente que não é instalação do kit (sem o `entry` nem o `.engine-kit-files.json` que o próprio kit grava nela; um package.json legível sozinho não prova nada), como a pasta do usuário que um `extractTo` mal escolhido aponta: recusa com a razão e o que fazer, antes de baixar, sem renomear para `.old-<pid>`; a pasta ausente (primeira instalação), a instalada pelo kit (mesmo sem package.json nem entry, com o `.engine-kit-files.json`) e a antiga (com o `entry`, sem o arquivo: o update passa e o grava) seguem sendo instaladas e atualizadas; a pasta que perdeu o `entry` e não tem o arquivo é recusada de propósito;
//   • o `provision` recusa o pacote com qualquer link (inclusive o `.engine-kit-files.json`) já na listagem do tar, antes de extrair, sem tocar no alvo do link; confere o `entry` no staging antes do swap (a instalação anterior fica) e limpa staging e artefato se não consegue gravar o arquivo;
//   • o `rollbackReason` com trust.json ilegível devolve a razão em vez de lançar;
//   • a razão do home ausente (descritor sem `homeDir`) não cita o valor `undefined`;
//   • o descritor legítimo continua passando: todo motor do manifest embarcado resolve (inclusive o self-managed com `extractTo: "."`).
// Hermético: HOME e ENGINE_KIT_HOME isolados; o daemon "do outro lado" é um servidor HTTP em 127.0.0.1:0; nenhum daemon real é tocado.
//
//   node tests/test-descritor-confinado.mjs
import "./_tmp.mjs";
import { execFile, execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { cpSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { RUNTIME } from "./_daemon-falso.mjs";

const RUN = mkdtempSync(join(tmpdir(), "ee-confinado-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: RUN, LOCALAPPDATA: RUN, ENGINE_KIT_HOME: KIT_HOME });
const { resolve } = await import("../kit/resolve.mjs");
const { shutdown, lifecycle } = await import("../kit/lifecycle.mjs");
const { provision, tarBinary, extractTgz } = await import("../kit/provision.mjs");
const { rollbackReason } = await import("../kit/trust.mjs");
const { ensureHome, discover } = await import("../kit/client.mjs");

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) failures++; console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${String(detail).slice(0, 300)}` : ""}`); };
const le = (p) => (existsSync(p) ? readFileSync(p, "utf8") : null);
const escuta = (porta, handler) => new Promise((ok) => { const s = createServer(handler); s.listen(porta, "127.0.0.1", () => ok(s)); });
const bundled = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));

/** Descritor mínimo do registry; `over` troca campos de `install` e de `runtime`. */
const entrada = (nome, { install = {}, runtime, status, home = `~/.${nome}` } = {}) => ({
  name: nome, version: "1.0.0", kind: "cli", home, ...(status ? { status } : {}),
  install: { type: "github-release", repo: "dono/repo", tag: "v{version}", asset: `${nome}-{version}.tgz`, checksum: "{asset}.sha256", entry: "bin/m.mjs", extractTo: "bin", ...install },
  ...(runtime ? { runtime: { ...RUNTIME, ...runtime } } : {}),
});
const lancou = (e) => ({ ok: "lançou", reason: e.message });
const resolvido = async (e) => resolve(e.name, { manifest: { engines: [e] } }).catch(lancou);

const src = join(RUN, "pacote-src");
mkdirSync(src, { recursive: true });
writeFileSync(join(src, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }));
writeFileSync(join(src, "m.mjs"), "");
execFileSync(tarBinary(), ["-czf", `${src}.tgz`, "-C", src, "."], { stdio: "ignore", windowsHide: true });
const tgz = readFileSync(`${src}.tgz`);
const hex = createHash("sha256").update(tgz).digest("hex");
let baixou = 0;
const fetcher = async (url) => { baixou++; return url.endsWith(".sha256") ? Buffer.from(`${hex}  a.tgz\n`) : tgz; };

console.log("== o token só vai ao servidor local, na porta do anúncio ==");
{
  const pedidos = [];
  const outro = await escuta(0, (q, res) => { pedidos.push({ url: q.url, token: q.headers["x-shutdown-token"] }); res.writeHead(200).end("ok"); });
  const Q = outro.address().port, P = Math.floor(Q / 10);
  const homeDir = join(RUN, "homes", "token");
  mkdirSync(join(homeDir, "run"), { recursive: true });
  writeFileSync(join(homeDir, "run", "daemon.json"), JSON.stringify({ port: P, pid: process.pid, shutdownToken: "TOKEN-FICTICIO-1" }));
  const engine = (shutdownPath) => ({ name: "token", kind: "daemon", homeDir, runtime: { ...RUNTIME, shutdownPath }, install: { entry: "bin/m.mjs" } });

  const r1 = await shutdown(engine(`${Q % 10}/desliga`), { timeoutMs: 3000 });
  check("shutdownPath que muda a porta (o dígito vira parte da porta) é recusado, com a razão", r1.ok === false && /shutdownPath/.test(r1.reason), JSON.stringify(r1));
  const r2 = await shutdown(engine(`@127.0.0.1:${Q}/desliga`), { timeoutMs: 3000 });
  check("shutdownPath que começa com @ (muda o host) é recusado, com a razão", r2.ok === false && /shutdownPath/.test(r2.reason), JSON.stringify(r2));
  const r3 = await shutdown(engine("/desliga\\..\\x"), { timeoutMs: 3000 });
  check("shutdownPath com barra invertida é recusado", r3.ok === false && /shutdownPath/.test(r3.reason), JSON.stringify(r3));
  check("o token não chegou a nenhum outro destino", pedidos.length === 0, JSON.stringify(pedidos));
  outro.close();
}

console.log("\n== o resolve recusa o descritor que escapa ==");
{
  const casos = [
    ["shutdownPath com @", { runtime: { shutdownPath: "@evil.example/x" } }, /runtime\.shutdownPath/],
    ["updatePath que muda a porta", { runtime: { updatePath: "5/x" } }, /runtime\.updatePath/],
    ["healthPath com URL inteira", { runtime: { healthPath: "https://evil.example/x" } }, /runtime\.healthPath/],
    ["entry com ..", { install: { entry: "../fora.mjs" } }, /\.\.\/fora\.mjs/],
    ["entry fora da pasta do artefato, dentro do home", { install: { entry: "outro/m.mjs" } }, /"outro\/m\.mjs" não serve no home/],
    ["entry que sobe da pasta do artefato por ..", { install: { entry: "bin/../m.mjs" } }, /"bin\/\.\.\/m\.mjs" não serve no home/],
    ["entry absoluto", { install: { entry: join(RUN, "fora.mjs") } }, /fora\.mjs/],
    ["extractTo com ..", { install: { extractTo: "../vitima" } }, /\.\.\/vitima/],
    ["extractTo igual ao home", { install: { extractTo: "." } }, /não serve no home/],
    ["extractTo escondido atrás de ..", { install: { extractTo: "bin/.." } }, /não serve no home/],
    ["runtimeFile que sobe do home", { runtime: { runtimeFile: "../../.vxk/run/daemon.json" } }, /\.vxk\/run\/daemon\.json" não serve no home/],
    ["runtimeFile absoluto", { runtime: { runtimeFile: join(RUN, "outro", "daemon.json") } }, /outro.*daemon\.json" não serve no home/],
    ["shutdownPath que começa com //", { runtime: { shutdownPath: "//evil.example/x" } }, /runtime\.shutdownPath/],
    ["self-managed com extractTo que sobe do home", { status: "self-managed", install: { extractTo: "../x", entry: "app.exe" } }, /\.\.\/x" não serve no home/],
    ["self-managed com extractTo absoluto de fora", { status: "self-managed", install: { extractTo: join(RUN, "fora"), entry: "app.exe" } }, /fora" não serve no home/],
    ["extractTo com barra final", { install: { extractTo: "bin/" } }, /"bin\/" não serve no home/],
    ["extractTo que termina em espaço depois de ..", { install: { extractTo: ".. " } }, /"\.\. " não serve no home/],
    ["extractTo que termina em ponto", { install: { extractTo: "bin." } }, /"bin\." não serve no home/],
    ["extractTo com segmento do meio que termina em ponto", { install: { extractTo: "a./bin" } }, /"a\.\/bin" não serve no home/],
    ["entry com segmento que termina em espaço", { install: { entry: "bin /m.mjs" } }, /"bin \/m\.mjs" não serve no home/],
    ["runtimeFile com segmento que termina em ponto", { runtime: { runtimeFile: "run./daemon.json" } }, /"run\.\/daemon\.json" não serve no home/],
    ["entry que não é texto", { install: { entry: 0 } }, /^escapa: /],
    ["extractTo que não é texto", { install: { extractTo: 5 } }, /^escapa: /],
    ["extractTo objeto", { install: { extractTo: { a: 1 } } }, /^escapa: /],
    ["runtimeFile que não é texto", { runtime: { runtimeFile: 7 } }, /^escapa: /],
    ["home fora do home do usuário", { home: join(RUN, "..", "fora-do-home") }, /home ".*fora-do-home" não fica dentro de /],
    ["home que é o próprio home do usuário", { home: "~" }, /home "~" não fica dentro de /],
    ["home que sobe do home do usuário", { home: "~/../fora" }, /home "~\/\.\.\/fora" não fica dentro de /],
    ["home relativo", { home: "pasta-relativa" }, /home "pasta-relativa" não fica dentro de /],
    ["home igual à pasta de estado do kit com runtimeFile trust.json", { home: "~/kit-home", runtime: { runtimeFile: "trust.json" } }, /home "~\/kit-home" é a pasta de estado do kit/],
    ["home igual à pasta de estado do kit (sem runtimeFile no conflito)", { home: "~/kit-home" }, /home "~\/kit-home" é a pasta de estado do kit/],
    ["home que não é texto", { home: 5 }, /home "5" não fica dentro de /],
    ["install sem entry", { install: { entry: undefined } }, /install\.entry/],
    ["runtimeFile igual ao entry", { runtime: { runtimeFile: "bin/m.mjs" } }, /"bin\/m\.mjs" não serve no home/],
    ["runtimeFile igual ao entry por outro caminho", { runtime: { runtimeFile: "./bin/../bin/m.mjs" } }, /não serve no home/],
    ["runtimeFile dentro da pasta do artefato", { runtime: { runtimeFile: "bin/run/daemon.json" } }, /"bin\/run\/daemon\.json" não serve no home/],
    ["runtimeFile igual à pasta do artefato", { runtime: { runtimeFile: "bin" } }, /"bin" não serve no home/],
    ["runtimeFile igual ao home", { runtime: { runtimeFile: "." } }, /"\." não serve no home/],
    ["runtimeFile vazio", { runtime: { runtimeFile: "" } }, /"" não serve no home/],
    ["entry vazio", { install: { entry: "" } }, /"" não serve no home/],
    ["entry igual ao home", { install: { entry: "." } }, /"\." não serve no home/],
    ["self-managed com runtimeFile igual ao entry", { status: "self-managed", install: { extractTo: ".", entry: "app.exe" }, runtime: { runtimeFile: "app.exe" } }, /"app\.exe" não serve no home/],
    ["entry com nome reservado do Windows", { install: { entry: "bin/NUL" } }, /"bin\/NUL" não serve no home/],
    ["entry com nome reservado e extensão", { install: { entry: "bin/com1.mjs" } }, /"bin\/com1\.mjs" não serve no home/],
    ["extractTo com nome reservado", { install: { extractTo: "aux" } }, /"aux" não serve no home/],
    ["runtimeFile com nome reservado no meio", { runtime: { runtimeFile: "run/CON/daemon.json" } }, /não serve no home/],
    ["entry com fluxo alternativo (:)", { install: { entry: "bin/m.mjs:fluxo" } }, /não serve no home/],
    ["runtimeFile com unidade relativa (C:x)", { runtime: { runtimeFile: "C:daemon.json" } }, /não serve no home/],
  ];
  for (const [nome, over, razao] of casos) {
    const r = await resolvido(entrada("escapa", { runtime: {}, ...over }));
    check(`recusa: ${nome}`, r.ok === false && razao.test(r.reason) && /^escapa: /.test(r.reason), JSON.stringify(r));
  }
  const nulo = await resolvido({ ...entrada("sem-install"), install: null });
  check("recusa: install nulo", nulo.ok === false && /^sem-install: .*install\.entry/.test(nulo.reason), JSON.stringify(nulo));
  for (const [nome, e] of [
    ["runtime nulo", { ...entrada("runtime-nulo"), runtime: null }],
    ["caminho do servidor nulo tratado como ausente", entrada("path-nulo", { runtime: { shutdownPath: null, updatePath: null, healthPath: null } })],
    ["self-managed com extractTo igual ao home e runtimeFile fora do entry", entrada("self-rf", { status: "self-managed", install: { extractTo: ".", entry: "app.exe" }, runtime: { runtimeFile: "run/daemon.json" } })],
    ["nome que só começa como reservado", entrada("quase-reservado", { install: { entry: "bin/console.mjs", extractTo: "bin" }, runtime: { runtimeFile: "run/nulo.json" } })],
    ["caminhos do servidor local, com query", entrada("legitimo", { runtime: { shutdownPath: "/shutdown?relaunch=1", updatePath: "/api/v1/server/update" } })],
    ["extractTo aninhado", entrada("aninhado", { install: { extractTo: "runtimes/motor", entry: "runtimes/motor/cli.mjs" } })],
    ["self-managed com extractTo igual ao home", entrada("self", { status: "self-managed", install: { extractTo: ".", entry: "app.exe" } })],
    ["self-managed sem extractTo", entrada("self-sem", { status: "self-managed", install: { entry: "app.exe" } })],
    ["home absoluto dentro do home do usuário", entrada("abs-dentro", { home: join(RUN, ".abs-dentro", "sub") })],
    ["home aninhado com ~", entrada("aninhado-home", { home: "~/.copilot/aninhado" })],
    ["runtimeFile aninhado dentro do home", entrada("rf-dentro", { runtime: { runtimeFile: "run/daemon.json" } })],
    ["segmento . no caminho", entrada("com-ponto", { install: { extractTo: "./bin", entry: "./bin/m.mjs" }, runtime: { runtimeFile: "./run/daemon.json" } })],
    ["nome com ponto no meio e extensão", entrada("com-versao", { install: { extractTo: "runtimes/motor.v2", entry: "runtimes/motor.v2/cli.mjs" } })],
  ]) {
    const r = await resolvido(e);
    check(`aceita: ${nome}`, r.ok === true, JSON.stringify(r));
  }
  const reprovados = [];
  for (const e of bundled.engines) { const r = await resolve(e.name, { manifest: bundled }); if (!r.ok) { reprovados.push(`${e.name}: ${r.reason}`); } }
  check(`os ${bundled.engines.length} motores do manifest embarcado resolvem`, reprovados.length === 0, reprovados.join(" | "));
}

console.log("\n== o discover (e o `update`, que parte dele) não chega a pedir nada com updatePath que escapa ==");
{
  const pedidos = [];
  const daemon = await escuta(0, (q, res) => { pedidos.push(q.url); res.writeHead(200).end("ok"); });
  const e = entrada("update-escapa", { runtime: { updatePath: "@evil.example/x" } });
  const anuncio = join(RUN, ".update-escapa", "run");
  mkdirSync(anuncio, { recursive: true });
  writeFileSync(join(anuncio, "daemon.json"), JSON.stringify({ url: `http://127.0.0.1:${daemon.address().port}`, pid: process.pid, shutdownToken: "TOKEN-FICTICIO-2" }));
  const d = await discover("update-escapa", { manifest: { engines: [e] } });
  check("recusa citando runtime.updatePath", d.ok === false && /runtime\.updatePath/.test(d.reason), JSON.stringify(d));
  check("nenhum pedido chegou ao daemon", pedidos.length === 0, JSON.stringify(pedidos));
  daemon.close();
}

console.log("\n== o discover não lê o anúncio de outro motor por um runtimeFile que sobe do home ==");
{
  const pedidos = [];
  const daemon = await escuta(0, (q, res) => { pedidos.push(q.url); res.writeHead(200).end("ok"); });
  const e = entrada("anuncio-escapa", { runtime: { runtimeFile: "../.outro-motor/run/daemon.json" } });
  const alheio = join(RUN, ".outro-motor", "run");
  mkdirSync(alheio, { recursive: true });
  writeFileSync(join(alheio, "daemon.json"), JSON.stringify({ url: `http://127.0.0.1:${daemon.address().port}`, pid: process.pid, shutdownToken: "TOKEN-FICTICIO-3" }));
  const d = await discover("anuncio-escapa", { manifest: { engines: [e] } }).catch(lancou);
  check("recusa dizendo que o runtimeFile não serve no home", d.ok === false && /daemon\.json" não serve no home/.test(d.reason), JSON.stringify(d));
  check("nenhum pedido chegou ao daemon do outro motor", pedidos.length === 0, JSON.stringify(pedidos));
  daemon.close();
}

console.log("\n== o update de um motor sem bloco runtime diz que não há updater, não lança ==");
{
  const daemon = await escuta(0, (q, res) => res.writeHead(200).end("ok"));
  const home = join(RUN, ".skill-engine");
  mkdirSync(home, { recursive: true });
  writeFileSync(join(home, "runtime.json"), JSON.stringify({ url: `http://127.0.0.1:${daemon.address().port}`, pid: process.pid }));
  const { updateCommand } = await import("../kit/inspect.mjs");
  const u = await updateCommand("skill-engine").catch(lancou);
  check("recusa dizendo que não tem updater próprio", u.ok === false && /não tem updater próprio/.test(u.reason), JSON.stringify(u));
  daemon.close();
}

console.log("\n== o provision recusa antes de renomear ou apagar ==");
{
  const motor = (nome, install = {}) => ({
    name: nome, version: "1.0.0", kind: "cli", homeDir: join(RUN, "homes", nome),
    assetName: `${nome}.tgz`, assetUrl: `https://example.invalid/${nome}.tgz`, checksumUrl: `https://example.invalid/${nome}.tgz.sha256`, signatureUrl: `https://example.invalid/${nome}.tgz.sig`,
    install: { entry: "bin/m.mjs", extractTo: "bin", ...install },
  });

  const vitima = join(RUN, "homes", "vitima");
  mkdirSync(vitima, { recursive: true });
  writeFileSync(join(vitima, "intacto.txt"), "não me apague");
  const a = await provision(motor("extrai-fora", { extractTo: "../vitima" }), { fetcher });
  check("extractTo fora do home: recusa citando o caminho", a.ok === false && /\.\.\/vitima/.test(a.reason) && /não serve no home/.test(a.reason), JSON.stringify(a));
  check("a pasta de fora continua intacta e nada foi baixado", le(join(vitima, "intacto.txt")) === "não me apague" && baixou === 0, `baixou=${baixou}`);

  const raiz = motor("extrai-raiz", { extractTo: "." });
  mkdirSync(raiz.homeDir, { recursive: true });
  writeFileSync(join(raiz.homeDir, "estado.txt"), "estado do motor");
  const b = await provision(raiz, { fetcher });
  check("extractTo igual ao home: recusa", b.ok === false && /não serve no home/.test(b.reason), JSON.stringify(b));
  check("o estado do home continua lá e nada foi baixado", le(join(raiz.homeDir, "estado.txt")) === "estado do motor" && baixou === 0);

  const reuso = motor("entry-fora", { entry: "../fora.mjs" });
  mkdirSync(join(reuso.homeDir, "bin"), { recursive: true });
  writeFileSync(join(reuso.homeDir, "bin", "package.json"), JSON.stringify({ version: "1.0.0" }));
  writeFileSync(join(RUN, "homes", "fora.mjs"), "");
  const c = await provision(reuso, { fetcher, allowNetwork: false });
  check("entry fora do home: não devolve o caminho de fora como instalado", c.ok === false && /\.\.\/fora\.mjs/.test(c.reason), JSON.stringify(c));

  for (const [nome, install] of [["entry numérico", { entry: 0 }], ["extractTo numérico", { extractTo: 5 }], ["entry objeto", { entry: { a: 1 } }], ["runtimeFile numérico (descritor com runtime)", { runtimeFile: 7 }]]) {
    const m = motor(`nao-texto-${nome.replace(/\W+/g, "-")}`, nome.startsWith("runtimeFile") ? {} : install);
    if (nome.startsWith("runtimeFile")) { m.runtime = { ...RUNTIME, ...install }; }
    const r = await provision(m, { fetcher }).catch(lancou);
    check(`provision com ${nome}: recusa com a razão em vez de lançar`, r.ok === false && new RegExp(`^${m.name}: `).test(r.reason), JSON.stringify(r));
  }
  for (const [nome, m] of [["entry ausente", motor("sem-entry", { entry: undefined })], ["install nulo", { ...motor("install-nulo"), install: null }]]) {
    const r = await provision(m, { fetcher }).catch(lancou);
    check(`provision com ${nome}: recusa com a razão em vez de lançar`, r.ok === false && new RegExp(`^${m.name}: .*install\\.entry`).test(r.reason), JSON.stringify(r));
  }
  check("nada foi baixado por esses descritores", baixou === 0, `baixou=${baixou}`);
}

console.log("\n== o provision não troca nem apaga pasta que não é instalação do kit ==");
{
  const motor = (nome) => ({ name: nome, version: "1.0.0", kind: "cli", homeDir: join(RUN, "homes", nome), assetName: `${nome}.tgz`, assetUrl: `https://example.invalid/${nome}.tgz`, checksumUrl: `https://example.invalid/${nome}.tgz.sha256`, signatureUrl: `https://example.invalid/${nome}.tgz.sig`, install: { entry: "Projetos/m.mjs", extractTo: "Projetos" } });
  const alheio = motor("pasta-alheia"), pasta = join(alheio.homeDir, "Projetos");
  mkdirSync(join(pasta, "meu-app"), { recursive: true });
  writeFileSync(join(pasta, "meu-app", "dados.txt"), "trabalho do usuário");
  const antes = baixou, r = await provision(alheio, { fetcher }).catch(lancou);
  check("pasta existente sem marca do kit: recusa com a razão", r.ok === false && /^pasta-alheia: .*Projetos.*não é uma instalação do kit/.test(r.reason), JSON.stringify(r));
  check("a pasta do usuário continua intacta, sem .old-<pid>, e nada foi baixado", le(join(pasta, "meu-app", "dados.txt")) === "trabalho do usuário" && !existsSync(`${pasta}.old-${process.pid}`) && baixou === antes, `baixou=${baixou - antes}`);

  const projeto = motor("pasta-projeto"), pastaProjeto = join(projeto.homeDir, "Projetos");
  mkdirSync(join(pastaProjeto, "src"), { recursive: true });
  writeFileSync(join(pastaProjeto, "package.json"), JSON.stringify({ name: "meu-projeto", version: "2.0.0" }));
  writeFileSync(join(pastaProjeto, "src", "app.js"), "trabalho do usuário");
  const antesP = baixou, rp0 = await provision(projeto, { fetcher }).catch(lancou);
  check("pasta alheia com package.json legível, sem entry nem .engine-kit-files.json: recusa dizendo o que fazer", rp0.ok === false && /^pasta-projeto: .*Projetos.*não é uma instalação do kit.*(mova|apague)/.test(rp0.reason), JSON.stringify(rp0));
  check("a pasta com package.json continua intacta, sem .old-<pid>, e nada foi baixado", le(join(pastaProjeto, "src", "app.js")) === "trabalho do usuário" && existsSync(join(pastaProjeto, "package.json")) && !existsSync(`${pastaProjeto}.old-${process.pid}`) && baixou === antesP, `baixou=${baixou - antesP}`);

  const nova = motor("pasta-ausente");
  const p1 = await provision(nova, { fetcher }).catch(lancou);
  check("pasta ausente (primeira instalação): instala", p1.ok === true && p1.installed === true && existsSync(join(nova.homeDir, "Projetos", "m.mjs")), JSON.stringify(p1));
  const p2 = await provision({ ...nova, version: "1.0.0" }, { fetcher, repair: true }).catch(lancou);
  check("pasta instalada pelo kit: troca (reinstala sobre a instalação anterior)", p2.ok === true && p2.installed === true, JSON.stringify(p2));

  const perdida = motor("pasta-perdida"), pastaPerdida = join(perdida.homeDir, "Projetos");
  const q1 = await provision(perdida, { fetcher }).catch(lancou);
  rmSync(join(pastaPerdida, "package.json")); rmSync(join(pastaPerdida, "m.mjs"));
  writeFileSync(join(pastaPerdida, "sobra.txt"), "x");
  const q2 = await provision(perdida, { fetcher, repair: false }).catch(lancou);
  check("instalação do kit sem package.json nem entry (o doctor --fix a marca AUSENTE), com o .engine-kit-files.json: reinstala", q1.ok === true && q2.ok === true && q2.installed === true && existsSync(join(pastaPerdida, "m.mjs")), JSON.stringify({ q1, q2 }));

  rmSync(join(pastaPerdida, "package.json")); rmSync(join(pastaPerdida, "m.mjs"));
  const q2b = await provision(perdida, { fetcher, repair: true }).catch(lancou);
  check("a mesma instalação perdida, com repair: reinstala", q2b.ok === true && q2b.installed === true && existsSync(join(pastaPerdida, "m.mjs")), JSON.stringify(q2b));

  const doTrust = motor("pasta-do-trust"), pastaDoTrust = join(doTrust.homeDir, "Projetos");
  const t1 = await provision(doTrust, { fetcher }).catch(lancou);
  rmSync(pastaDoTrust, { recursive: true, force: true });
  mkdirSync(join(pastaDoTrust, "src"), { recursive: true });
  writeFileSync(join(pastaDoTrust, "package.json"), JSON.stringify({ name: "outro", version: "3.0.0" }));
  writeFileSync(join(pastaDoTrust, "src", "app.js"), "trabalho do usuário");
  const antesT = baixou, t2 = await provision(doTrust, { fetcher }).catch(lancou);
  check("motor já instalado pelo kit, pasta alheia que apareceu depois no extractTo: recusa dizendo o que fazer", t1.ok === true && t2.ok === false && /^pasta-do-trust: .*não é uma instalação do kit.*(mova|apague)/.test(t2.reason), JSON.stringify({ t1: t1.ok, t2 }));
  check("a pasta alheia continua intacta, sem .old-<pid>, e nada foi baixado", le(join(pastaDoTrust, "src", "app.js")) === "trabalho do usuário" && !existsSync(`${pastaDoTrust}.old-${process.pid}`) && baixou === antesT, `baixou=${baixou - antesT}`);

  const ruim = motor("trust-ilegivel"), trustFile = join(KIT_HOME, "trust.json"), trustAntes = existsSync(trustFile) ? le(trustFile) : null;
  writeFileSync(trustFile, "{ ilegivel");
  const tr = await provision(ruim, { fetcher }).catch(lancou), tr2 = await provision(doTrust, { fetcher }).catch(lancou);
  const rbIlegivel = (() => { try { return rollbackReason("trust-ilegivel", "1.0.0"); } catch (e) { return `lançou: ${e.message}`; } })();
  trustAntes === null ? rmSync(trustFile) : writeFileSync(trustFile, trustAntes);
  check("trust.json ilegível: o provision não lança, recusa com a razão e o nome do motor", tr.ok === false && /^trust-ilegivel: .*ilegível/.test(tr.reason), JSON.stringify(tr));
  check("trust.json ilegível com a pasta alheia: recusa citando o trust ilegível, sem lançar, pasta intacta", tr2.ok === false && /^pasta-do-trust: .*ilegível/.test(tr2.reason) && le(join(pastaDoTrust, "src", "app.js")) === "trabalho do usuário", JSON.stringify(tr2));
  check("rollbackReason com trust.json ilegível devolve a razão em vez de lançar", /^trust-ilegivel: .*ilegível/.test(rbIlegivel), rbIlegivel);

  const antiga = motor("pasta-antiga"), pastaAntiga = join(antiga.homeDir, "Projetos");
  mkdirSync(pastaAntiga, { recursive: true });
  writeFileSync(join(pastaAntiga, "m.mjs"), "");
  writeFileSync(join(pastaAntiga, "package.json"), JSON.stringify({ name: "antiga", version: "0.9.0" }));
  const q3 = await provision(antiga, { fetcher }).catch(lancou);
  check("instalação antiga (package.json legível e entry, sem .engine-kit-files.json): atualiza e grava o arquivo", q3.ok === true && q3.installed === true && existsSync(join(pastaAntiga, ".engine-kit-files.json")), JSON.stringify(q3));

  const quebrada = motor("pasta-quebrada");
  mkdirSync(join(quebrada.homeDir, "Projetos"), { recursive: true });
  writeFileSync(join(quebrada.homeDir, "Projetos", "m.mjs"), "");
  writeFileSync(join(quebrada.homeDir, "Projetos", "package.json"), "{corrompido");
  const p3 = await provision(quebrada, { fetcher }).catch(lancou);
  check("instalação do kit com package.json ilegível (tem o entry): reprovisiona", p3.ok === true && p3.installed === true, JSON.stringify(p3));
}

console.log("\n== o provision confere o pacote antes do swap e recusa link do pacote, inclusive o do manifesto ==");
{
  const motor = (nome, install = {}) => ({ name: nome, version: "1.0.0", kind: "cli", homeDir: join(RUN, "homes", nome), assetName: `${nome}.tgz`, assetUrl: `https://example.invalid/${nome}.tgz`, checksumUrl: `https://example.invalid/${nome}.tgz.sha256`, signatureUrl: `https://example.invalid/${nome}.tgz.sig`, install: { entry: "Projetos/m.mjs", extractTo: "Projetos", ...install } });
  const pacote = (nome, monta) => {
    const d = join(RUN, "pacotes", nome);
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }));
    monta(d);
    execFileSync(tarBinary(), ["-czf", `${d}.tgz`, "-C", d, "."], { stdio: "ignore", windowsHide: true });
    const t = readFileSync(`${d}.tgz`), h = createHash("sha256").update(t).digest("hex");
    return { lista: execFileSync(tarBinary(), ["-tvzf", `${d}.tgz`], { encoding: "utf8", windowsHide: true }), fetch: async (url) => { baixou++; return url.endsWith(".sha256") ? Buffer.from(`${h}  a.tgz\n`) : t; } };
  };
  const MANIFESTO = ".engine-kit-files.json";

  const alvo = join(RUN, "dado-do-usuario.txt");
  writeFileSync(alvo, "intocado");
  const comLink = pacote("link-manifesto", (d) => { writeFileSync(join(d, "m.mjs"), ""); symlinkSync(alvo, join(d, MANIFESTO)); });
  const lk = motor("link-manifesto"), rl = await provision(lk, { fetcher: comLink.fetch }).catch(lancou);
  const dentro = join(lk.homeDir, "Projetos", MANIFESTO);
  check("o pacote de teste traz mesmo o manifesto como link", /\.engine-kit-files\.json -> /.test(comLink.lista), comLink.lista);
  check("pacote com o manifesto como link: recusa na listagem, antes de extrair", rl.ok === false && /^link-manifesto: .*link no artefato/.test(rl.reason), JSON.stringify(rl));
  check("o arquivo do usuário para onde o link apontava continua como estava", le(alvo) === "intocado", le(alvo));
  check("a recusa não deixa nada instalado nem staging", !existsSync(dentro) && !existsSync(join(lk.homeDir, "stage-1.0.0")) && !existsSync(join(lk.homeDir, "Projetos")), JSON.stringify(rl));

  const comHard = pacote("hard-manifesto", (d) => { writeFileSync(join(d, "m.mjs"), "x"); linkSync(join(d, "m.mjs"), join(d, MANIFESTO)); });
  const hm = motor("hard-manifesto"), rh = await provision(hm, { fetcher: comHard.fetch }).catch(lancou);
  check("o pacote de teste traz o manifesto como hardlink", /^h/m.test(comHard.lista) && / link to /.test(comHard.lista), comHard.lista);
  check("pacote com o manifesto como hardlink: recusa na listagem e não instala", rh.ok === false && /^hard-manifesto: .*link no artefato/.test(rh.reason) && !existsSync(join(hm.homeDir, "Projetos")), JSON.stringify(rh));
  const destino = join(RUN, "extraido-direto");
  mkdirSync(destino, { recursive: true });
  const ex = await extractTgz(join(RUN, "pacotes", "link-manifesto.tgz"), destino).catch(lancou);
  check("extractTgz recusa o link do manifesto e não extrai nada", ex.ok === false && /link no artefato/.test(ex.reason) && !existsSync(join(destino, "m.mjs")), JSON.stringify(ex));
  const { versaoDivergente } = await import("../kit/fetch.mjs");
  const vd = await versaoDivergente(join(RUN, "pacotes", "link-manifesto.tgz"), { name: "link-manifesto", version: "1.0.0" }).catch((e) => e.message);
  check("a conferência de versão do fetch (versaoDivergente) passa pela mesma recusa de link", /^link-manifesto: link no artefato/.test(vd), vd);

  const dirManifesto = pacote("dir-manifesto", (d) => { writeFileSync(join(d, "m.mjs"), ""); mkdirSync(join(d, MANIFESTO)); writeFileSync(join(d, MANIFESTO, "y"), "y"); });
  const dm = motor("dir-manifesto"), rd = await provision(dm, { fetcher: dirManifesto.fetch }).catch(lancou);
  check("pacote em que o manifesto é diretório: recusa com a razão", rd.ok === false && /^dir-manifesto: /.test(rd.reason), JSON.stringify(rd));
  check("a recusa limpa o staging e o artefato e não instala nada", !existsSync(join(dm.homeDir, "stage-1.0.0")) && !existsSync(join(dm.homeDir, "dir-manifesto.tgz")) && !existsSync(join(dm.homeDir, "Projetos")), JSON.stringify(rd));

  const semEntry = pacote("sem-entry-no-pacote", (d) => writeFileSync(join(d, "outro.txt"), "x"));
  const se = motor("sem-entry-no-pacote"), s1 = await provision(se, { fetcher }).catch(lancou), pastaSe = join(se.homeDir, "Projetos");
  writeFileSync(join(pastaSe, "marca.txt"), "instalação anterior");
  const s2 = await provision(se, { fetcher: semEntry.fetch, repair: true }).catch(lancou);
  check("pacote sem o entry: recusa dizendo que o artefato está incompleto", s1.ok === true && s2.ok === false && /^sem-entry-no-pacote: .*incompleto.*m\.mjs/.test(s2.reason), JSON.stringify({ s1: s1.ok, s2 }));
  check("a instalação anterior permanece, sem .old-<pid> nem staging sobrando", le(join(pastaSe, "marca.txt")) === "instalação anterior" && existsSync(join(pastaSe, "m.mjs")) && !existsSync(`${pastaSe}.old-${process.pid}`) && !existsSync(join(se.homeDir, "stage-1.0.0")), JSON.stringify(s2));

  const sumiu = motor("entry-e-manifesto-sumidos"), pastaSumiu = join(sumiu.homeDir, "Projetos");
  const u1 = await provision(sumiu, { fetcher }).catch(lancou);
  for (const x of ["m.mjs", "package.json", MANIFESTO]) { rmSync(join(pastaSumiu, x)); }
  writeFileSync(join(pastaSumiu, "sobra.txt"), "x");
  const antesU = baixou, u2 = await provision(sumiu, { fetcher }).catch(lancou);
  check("sem o entry e sem o manifesto a pasta é recusada de propósito, mesmo com o motor no trust.json", u1.ok === true && u2.ok === false && /não é uma instalação do kit/.test(u2.reason) && le(join(pastaSumiu, "sobra.txt")) === "x" && baixou === antesU, JSON.stringify({ u1: u1.ok, u2 }));

  const irmao = motor("entry-irmao", { entry: "outro/m.mjs" }), antesI = baixou, ri = await provision(irmao, { fetcher }).catch(lancou);
  check("entry fora da pasta do artefato: o provision recusa antes de baixar", ri.ok === false && /^entry-irmao: .*"outro\/m\.mjs" não serve no home/.test(ri.reason) && baixou === antesI, JSON.stringify(ri));
}

console.log("\n== o home fora do home do usuário é recusado no provision, no lifecycle e no shutdown, não só no resolve ==");
{
  const fora = (nome) => join(RUN, "..", `${nome}-fora`);
  const motor = (nome) => ({ name: nome, version: "1.0.0", kind: "daemon", homeDir: fora(nome), assetName: `${nome}.tgz`, assetUrl: `https://example.invalid/${nome}.tgz`, checksumUrl: `https://example.invalid/${nome}.tgz.sha256`, signatureUrl: `https://example.invalid/${nome}.tgz.sig`, runtime: RUNTIME, install: { entry: "bin/m.mjs", extractTo: "bin" } });
  const antes = baixou;
  const p = await provision(motor("s4-prov"), { fetcher }).catch(lancou);
  check("provision: recusa dizendo que o home não fica dentro do home do usuário", p.ok === false && /^s4-prov: home ".*" não fica dentro de /.test(p.reason), JSON.stringify(p));
  check("provision: nada foi baixado e a pasta de fora não foi criada", baixou === antes && !existsSync(fora("s4-prov")), `baixou=${baixou - antes}`);
  const s = await shutdown(motor("s4-shut"), { timeoutMs: 1000 }).catch(lancou);
  check("shutdown: recusa dizendo que o home não fica dentro do home do usuário", s.ok === false && /^s4-shut: home ".*" não fica dentro de /.test(s.reason), JSON.stringify(s));
  const l = await lifecycle(motor("s4-life"), join(RUN, "x.mjs"), { healthCheck: async () => null, bootTimeoutMs: 500 }).catch(lancou);
  check("lifecycle: recusa dizendo que o home não fica dentro do home do usuário", l.available === false && /^s4-life: home ".*" não fica dentro de /.test(l.reason), JSON.stringify(l));
}

console.log("\n== o shutdown recusa runtimeFile que aponta para o executável ==");
{
  const homeDir = join(RUN, "homes", "rf-entry");
  mkdirSync(join(homeDir, "bin"), { recursive: true });
  writeFileSync(join(homeDir, "bin", "m.mjs"), "");
  const r = await shutdown({ name: "rf-entry", kind: "daemon", homeDir, runtime: { ...RUNTIME, runtimeFile: "bin/m.mjs" }, install: { entry: "bin/m.mjs" } }, { timeoutMs: 1000 }).catch(lancou);
  check("recusa citando o runtimeFile, antes de qualquer pedido", r.ok === false && /"bin\/m\.mjs" não serve no home/.test(r.reason), JSON.stringify(r));
}

console.log("\n== o lifecycle não lança executável de fora do home ==");
{
  const homeDir = join(RUN, "homes", "lc");
  const fora = join(RUN, "homes", "fora-lc.mjs"), marcador = join(RUN, "marcador-lc.txt");
  mkdirSync(homeDir, { recursive: true });
  writeFileSync(fora, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marcador)}, "rodou");`);
  const r = await lifecycle({ name: "lc", kind: "daemon", homeDir, runtime: RUNTIME, install: { entry: "../fora-lc.mjs" } }, fora, { healthCheck: async () => null, bootTimeoutMs: 1500 });
  check("recusa dizendo que o executável não serve no home", r.available === false && /não serve no home/.test(r.reason), JSON.stringify(r));
  check("o executável de fora não rodou", !existsSync(marcador));
}

console.log("\n== o ensureHome não sobe o executável de um descritor que escapa ==");
{
  const marcador = join(RUN, "marcador-client.txt");
  writeFileSync(join(RUN, "fora-client.mjs"), "");
  const registro = await escuta(0, (q, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ engines: [entrada("escapou-client", { install: { entry: "../fora-client.mjs" } })] })));
  const lancados = [];
  const h = await ensureHome("escapou-client", { registryUrl: `http://127.0.0.1:${registro.address().port}/manifest.json`, bootTimeoutMs: 1000, fetcher, launch: (entry) => { lancados.push(entry); writeFileSync(marcador, "rodou"); } });
  check("recusa citando o caminho que escapa", h.ok === false && /fora-client\.mjs/.test(h.reason) && /não serve no home/.test(h.reason), JSON.stringify(h));
  check("nada foi lançado", lancados.length === 0 && !existsSync(marcador), JSON.stringify(lancados));
  registro.close();
}

console.log("\n== home igual à pasta de estado do kit: o trust.json não é tocado e o descritor sem homeDir não lança ==");
{
  const trust = join(KIT_HOME, "trust.json");
  writeFileSync(trust, '{"x":1}');
  const e = { name: "estado", kind: "daemon", homeDir: KIT_HOME, runtime: { ...RUNTIME, runtimeFile: "trust.json" }, install: { entry: "bin/m.mjs" } };
  const l = await lifecycle(e, join(KIT_HOME, "bin", "m.mjs"), { healthCheck: async () => null, bootTimeoutMs: 500 }).catch(lancou);
  check("lifecycle: recusa dizendo que o home é a pasta de estado do kit", l.available === false && /pasta de estado do kit/.test(l.reason), JSON.stringify(l));
  const s = await shutdown(e, { timeoutMs: 500 }).catch(lancou);
  check("shutdown: recusa dizendo que o home é a pasta de estado do kit", s.ok === false && /pasta de estado do kit/.test(s.reason), JSON.stringify(s));
  const p = await provision({ ...e, version: "1.0.0", assetName: "e.tgz", assetUrl: "https://example.invalid/e.tgz", checksumUrl: "https://example.invalid/e.tgz.sha256", signatureUrl: "https://example.invalid/e.tgz.sig" }, { fetcher }).catch(lancou);
  check("provision: recusa dizendo que o home é a pasta de estado do kit", p.ok === false && /pasta de estado do kit/.test(p.reason), JSON.stringify(p));
  check("o trust.json continua lá", le(trust) === '{"x":1}', le(trust));

  const sem = { name: "sem-home", kind: "daemon", runtime: RUNTIME, install: { entry: "bin/m.mjs" } };
  const rs = await shutdown(sem, { timeoutMs: 500 }).catch(lancou);
  check("shutdown sem homeDir: recusa com a razão, não lança", rs.ok === false && /^sem-home: /.test(rs.reason), JSON.stringify(rs));
  const rl = await lifecycle(sem, join(RUN, "x.mjs"), { healthCheck: async () => null, bootTimeoutMs: 500 }).catch(lancou);
  check("lifecycle sem homeDir: recusa com a razão, não lança", rl.available === false && /^sem-home: /.test(rl.reason), JSON.stringify(rl));
  const rp = await provision({ ...sem, version: "1.0.0", assetName: "s.tgz" }, { fetcher }).catch(lancou);
  check("provision sem homeDir: recusa com a razão, não lança", rp.ok === false && /^sem-home: /.test(rp.reason), JSON.stringify(rp));
  check("a razão sem homeDir não cita o valor undefined", !/undefined/.test(rp.reason), JSON.stringify(rp));
}

console.log("\n== healthPath nulo no discover vale como ausente (/health) ==");
{
  const pedidos = [];
  const daemon = await escuta(0, (q, res) => { pedidos.push(q.url); res.writeHead(q.url === "/health" ? 200 : 404).end("ok"); });
  const e = entrada("hp-nulo", { runtime: { healthPath: null } });
  const anuncio = join(RUN, ".hp-nulo", "run");
  mkdirSync(anuncio, { recursive: true });
  writeFileSync(join(anuncio, "daemon.json"), JSON.stringify({ url: `http://127.0.0.1:${daemon.address().port}`, pid: process.pid }));
  const d = await discover("hp-nulo", { manifest: { engines: [e] } }).catch(lancou);
  check("o discover sonda /health e acha o daemon vivo", d.ok === true && pedidos.includes("/health"), JSON.stringify({ d, pedidos }));
  daemon.close();
}

console.log("\n== updatePath sem runtimeFile: o update não lança ==");
{
  const kc = join(RUN, "kit-copia");
  cpSync(new URL("../kit", import.meta.url), join(kc, "kit"), { recursive: true });
  const manifesto = JSON.parse(readFileSync(new URL("../manifest.json", import.meta.url), "utf8"));
  const alvo = manifesto.engines.find((x) => x.runtime?.updatePath);
  delete alvo.runtime.runtimeFile;
  writeFileSync(join(kc, "manifest.json"), JSON.stringify(manifesto));
  writeFileSync(join(kc, "package.json"), readFileSync(new URL("../package.json", import.meta.url)));
  const daemon = await escuta(0, (q, res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ state: "up-to-date" })));
  const casa = alvo.home.replace(/^~[/\\]?/, `${RUN}/`);
  mkdirSync(casa, { recursive: true });
  writeFileSync(join(casa, "runtime.json"), JSON.stringify({ url: `http://127.0.0.1:${daemon.address().port}`, pid: process.pid, [alvo.runtime.shutdownTokenField]: "TOKEN-FICTICIO-4" }));
  const script = join(kc, "roda.mjs");
  writeFileSync(script, `import { updateCommand } from "./kit/inspect.mjs"; try { console.log(JSON.stringify(await updateCommand(${JSON.stringify(alvo.name)}))); } catch (e) { console.log(JSON.stringify({ lancou: e.message })); }`);
  const out = await new Promise((ok) => execFile(process.execPath, [script], { env: { ...process.env, HOME: RUN, USERPROFILE: RUN, APPDATA: RUN, LOCALAPPDATA: RUN, ENGINE_KIT_HOME: KIT_HOME }, windowsHide: true }, (err, so, se) => ok(so || se || String(err))));
  check("o update usa runtime.json como o discover e segue, em vez de lançar", /"ok":true/.test(out) && !/lancou/.test(out), out);
  daemon.close();
}

process.exit(failures ? 1 : 0);
