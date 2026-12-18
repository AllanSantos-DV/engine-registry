// test-list-registry.mjs — `engine-kit list --registry` lista o catálogo que o registry publica e marca cada entrada contra o manifest embarcado.
//
// O que precisa ser verdade:
//   • cada motor do registry vem marcado: `novo` (o manifest embarcado não traz), `difere` (versão diferente, com a embarcada) ou `igual`;
//     plataforma sem build, pending-release e descritor que o `resolve` recusa aparecem na linha, sem derrubar as outras;
//   • com `apps`, os apps do registry entram com a mesma marca; sem ela o retorno não traz o campo;
//   • `platforms` que não é lista de textos (null, texto, número dentro) não derruba nada: a linha vem recusada e sem plataformas, e as outras linhas seguem, em motor e em app;
//   • registry fora, HTTP de erro ou corpo que não é manifest é ERRO ALTO: nunca a lista embarcada passando por catálogo; `--apps` num registry sem a lista `apps` também (não vira lista vazia);
//     entrada sem name ou version, em motor ou em app, recusa a lista inteira;
//   • pelo CLI: texto e --json, falha com exit 1 (também em --json, `{ ok:false, reason }`), `--registry-url` sem `--registry` recusado,
//     `list` sem a flag igual ao de antes, o uso documenta a flag e nada é gravado (nem o cache do descritor).
// Hermético: registry de memória (servidor em 127.0.0.1 na lib, rede falsa no CLI); HOME, USERPROFILE, APPDATA, LOCALAPPDATA e
// ENGINE_KIT_HOME isolados, e as pastas reais do dono são conferidas antes e depois.
//
//   node tests/test-list-registry.mjs
import "./_tmp.mjs";
import { fotografarPastasReais } from "./_pastas-reais.mjs";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const reais = fotografarPastasReais();

const RUN = mkdtempSync(join(tmpdir(), "ee-listreg-"));
const KIT_HOME = join(RUN, "kit-home");
mkdirSync(KIT_HOME, { recursive: true });
Object.assign(process.env, { HOME: RUN, USERPROFILE: RUN, APPDATA: join(RUN, "appdata"), LOCALAPPDATA: join(RUN, "local-app-data"), ENGINE_KIT_HOME: KIT_HOME, ENGINE_KIT_NO_AUTO_UPDATE: "1" });
const { criarRegistroFalso } = await import("./_registro-falso.mjs");
const { criarCliOffline } = await import("./_kit-copiado.mjs");
const { listRegistryCommand, listCommand } = await import("../kit/ensure.mjs");
const { DEFAULT_REGISTRY_URL } = await import("../kit/resolve.mjs");
const { registry } = await criarRegistroFalso(RUN);

let failures = 0;
const check = (name, cond, detail = "") => { if (!cond) { failures++; } console.log(`${cond ? "  OK  " : " FALHA"} ${name}${!cond && detail ? ` — ${detail}` : ""}`); };

const app = (name, version) => ({ name, version, summary: `resumo de ${name}`, platforms: ["any"], release: { repo: "x/y", tag: `${name}-v{version}`, assets: [{ name: `${name}-{version}.tgz`, platform: "any", checksum: "{asset}.sha256" }] } });
const embarcado = { ...registry({ alfa: "1.0.0", beta: "1.0.0" }).manifest, apps: [app("app-a", "1.0.0")] };
const publicado = registry({ alfa: "1.0.0", beta: "1.1.0", gama: "1.0.0", delta: "1.0.0", epsilon: "1.0.0", zeta: "1.0.0" }, { extra: { delta: { platforms: ["plan9-mips"] }, epsilon: { status: "pending-release" } } }).manifest;
publicado.engines.find((e) => e.name === "zeta").install.asset = "../fora.tgz";
publicado.apps = [app("app-a", "1.1.0"), app("app-b", "1.0.0")];
const linha = (r, nome) => r.engines?.find((e) => e.name === nome);

const servir = async (corpo, status = 200) => {
  const s = createServer((_q, res) => res.writeHead(status, { "content-type": "application/json" }).end(typeof corpo === "string" ? corpo : JSON.stringify(corpo)));
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  return { s, url: `http://127.0.0.1:${s.address().port}/manifest.json` };
};

console.log("== a marca de cada motor do registry ==");
{
  const reg = await servir(publicado);
  const r = await listRegistryCommand({ bundled: embarcado, registryUrl: reg.url, platform: "win32-x64" });
  check("ok, o registry consultado e a plataforma, na ordem do registry", r.ok === true && r.registry === reg.url && r.platform === "win32-x64" && r.engines.map((e) => e.name).join() === "alfa,beta,gama,delta,epsilon,zeta", JSON.stringify(r));
  check("igual: mesma versão da embarcada", linha(r, "alfa")?.marca === "igual" && linha(r, "alfa").embarcada === "1.0.0" && linha(r, "alfa").version === "1.0.0", JSON.stringify(linha(r, "alfa")));
  check("difere: a versão do registry e a embarcada lado a lado", linha(r, "beta")?.marca === "difere" && linha(r, "beta").version === "1.1.0" && linha(r, "beta").embarcada === "1.0.0", JSON.stringify(linha(r, "beta")));
  check("novo: o manifest embarcado não traz (embarcada null)", linha(r, "gama")?.marca === "novo" && linha(r, "gama").embarcada === null, JSON.stringify(linha(r, "gama")));
  check("plataforma sem build: supported false e a lista de plataformas", linha(r, "delta")?.supported === false && linha(r, "delta").platforms.join() === "plan9-mips" && linha(r, "alfa").supported === true, JSON.stringify(linha(r, "delta")));
  check("pending-release aparece com o status, sem ser recusado", linha(r, "epsilon")?.status === "pending-release" && !("recusado" in linha(r, "epsilon")) && !("status" in linha(r, "alfa")), JSON.stringify(linha(r, "epsilon")));
  check("descritor que o resolve recusa vem com o motivo e não derruba as outras linhas", /não é um nome de arquivo/.test(linha(r, "zeta")?.recusado ?? "") && !("recusado" in linha(r, "alfa")) && r.engines.length === 6, JSON.stringify(linha(r, "zeta")));
  check("sem `apps` o retorno não traz o campo", !("apps" in r));
  const comApps = await listRegistryCommand({ bundled: embarcado, registryUrl: reg.url, platform: "win32-x64", apps: true });
  check("com `apps`: os do registry com a mesma marca (difere, novo)", comApps.ok && comApps.apps.map((a) => `${a.name}:${a.marca}:${a.version}:${a.embarcada}`).join() === "app-a:difere:1.1.0:1.0.0,app-b:novo:1.0.0:null" && comApps.apps.every((a) => a.supported === true && a.summary), JSON.stringify(comApps.apps));
  check("`apps` não mexe nos motores", JSON.stringify(comApps.engines) === JSON.stringify(r.engines));
  reg.s.close();
}

console.log("\n== falha de rede é erro alto, nunca o embarcado ==");
{
  const morto = await servir(publicado);
  morto.s.close();
  await new Promise((r) => setTimeout(r, 50));
  const fora = await listRegistryCommand({ bundled: embarcado, registryUrl: morto.url });
  check("registry fora: ok false, o motivo cita o registry e a URL, e nenhuma lista", fora.ok === false && /registry inacessível/.test(fora.reason) && fora.reason.includes(morto.url) && !("engines" in fora), JSON.stringify(fora));
  const e500 = await servir("erro", 500);
  const r500 = await listRegistryCommand({ bundled: embarcado, registryUrl: e500.url });
  check("HTTP 500: ok false com o status", r500.ok === false && /registry inacessível.*HTTP 500/.test(r500.reason) && !("engines" in r500), JSON.stringify(r500));
  e500.s.close();
  const lixo = await servir("isto não é json");
  const rl = await listRegistryCommand({ bundled: embarcado, registryUrl: lixo.url });
  check("corpo que não é JSON: ok false", rl.ok === false && /registry inacessível/.test(rl.reason) && !("engines" in rl), JSON.stringify(rl));
  lixo.s.close();
  const sem = await servir({ apps: [] });
  const rs = await listRegistryCommand({ bundled: embarcado, registryUrl: sem.url });
  check("JSON sem a lista engines: ok false dizendo que não é manifest do registry", rs.ok === false && /não traz a lista engines/.test(rs.reason), JSON.stringify(rs));
  sem.s.close();
  const torto = await servir({ engines: [{ name: "x" }] });
  const rt = await listRegistryCommand({ bundled: embarcado, registryUrl: torto.url });
  check("entrada sem version: ok false com a posição, sem lançar", rt.ok === false && /engines\[0\]/.test(rt.reason), JSON.stringify(rt));
  torto.s.close();
  const semNome = await servir({ engines: [{ version: "1.0.0" }] });
  const rn = await listRegistryCommand({ bundled: embarcado, registryUrl: semNome.url });
  check("entrada sem name: ok false e nenhuma lista", rn.ok === false && /engines\[0\]: sem name ou version|engines\[0\] sem name ou version/.test(rn.reason) && !("engines" in rn), JSON.stringify(rn));
  semNome.s.close();
  const appTorto = await servir({ engines: publicado.engines.slice(0, 1), apps: [app("ok", "1.0.0"), { name: "sem-versao" }] });
  const ra = await listRegistryCommand({ bundled: embarcado, registryUrl: appTorto.url, apps: true });
  check("app sem version: a lista inteira é recusada (ok false, sem motores nem apps), com a posição", ra.ok === false && /apps\[1\]/.test(ra.reason) && !("engines" in ra) && !("apps" in ra), JSON.stringify(ra));
  const rm = await listRegistryCommand({ bundled: embarcado, registryUrl: appTorto.url });
  check("sem --apps o campo apps do registry nem é olhado", rm.ok === true && rm.engines.length === 1 && !("apps" in rm), JSON.stringify(rm));
  appTorto.s.close();
  const semApps = await servir({ engines: publicado.engines.slice(0, 1) });
  const rsa = await listRegistryCommand({ bundled: embarcado, registryUrl: semApps.url, apps: true });
  check("--apps num registry sem a lista apps: ok false dizendo que ele não publica apps, não lista vazia", rsa.ok === false && /não traz a lista apps/.test(rsa.reason) && /não publica apps/.test(rsa.reason) && !("apps" in rsa), JSON.stringify(rsa));
  const rsb = await listRegistryCommand({ bundled: embarcado, registryUrl: semApps.url });
  check("o mesmo registry sem --apps lista os motores normalmente", rsb.ok === true && rsb.engines.length === 1, JSON.stringify(rsb));
  semApps.s.close();
  const vazio = await servir({ engines: publicado.engines.slice(0, 1), apps: [] });
  const rv = await listRegistryCommand({ bundled: embarcado, registryUrl: vazio.url, apps: true });
  check("registry com apps: [] (publica, mas sem nenhum) é lista vazia legítima", rv.ok === true && Array.isArray(rv.apps) && rv.apps.length === 0, JSON.stringify(rv));
  vazio.s.close();
}

console.log("\n== platforms que não é lista não derruba as outras linhas ==");
const comPlatformsRuins = registry({ alfa: "1.0.0", nulo: "1.0.0", texto: "1.0.0", numero: "1.0.0" }).manifest;
comPlatformsRuins.engines.find((e) => e.name === "nulo").platforms = null;
comPlatformsRuins.engines.find((e) => e.name === "texto").platforms = "win32-x64";
comPlatformsRuins.engines.find((e) => e.name === "numero").platforms = ["win32-x64", 7];
comPlatformsRuins.apps = [app("app-nulo", "1.0.0"), app("app-bom", "1.0.0")];
comPlatformsRuins.apps[0].platforms = null;
{
  const reg = await servir(comPlatformsRuins);
  const r = await listRegistryCommand({ bundled: embarcado, registryUrl: reg.url, platform: "win32-x64", apps: true }).catch((e) => ({ lancou: e.message }));
  check("não lança: a promessa resolve com ok true", r.ok === true, JSON.stringify(r));
  for (const n of ["nulo", "texto", "numero"]) {
    check(`${n}: linha recusada citando platforms, sem plataformas e fora do suportado`, /platforms/.test(linha(r, n)?.recusado ?? "") && linha(r, n).supported === false && Array.isArray(linha(r, n).platforms) && linha(r, n).platforms.length === 0, JSON.stringify(linha(r, n)));
  }
  check("as outras linhas seguem intactas", linha(r, "alfa")?.supported === true && !("recusado" in linha(r, "alfa")) && r.engines.length === 4, JSON.stringify(r.engines));
  check("app com platforms null: recusado, e o outro app segue", /platforms/.test(r.apps?.[0]?.recusado ?? "") && r.apps[0].supported === false && r.apps[1].supported === true && !("recusado" in r.apps[1]), JSON.stringify(r.apps));
  reg.s.close();
}

console.log("\n== pelo CLI ==");
{
  const URL_PROPRIA = "https://registro.exemplo.test/manifest.json", URL_RUIM = "https://ruim.exemplo.test/manifest.json";
  const { cli } = await criarCliOffline(RUN, { manifest: embarcado, artefatos: {}, kitHome: KIT_HOME, extras: { [URL_PROPRIA]: Buffer.from(JSON.stringify(publicado)), [DEFAULT_REGISTRY_URL]: Buffer.from(JSON.stringify(publicado)), [URL_RUIM]: Buffer.from(JSON.stringify(comPlatformsRuins)) } });
  const json = (r) => { try { return JSON.parse(r.stdout); } catch { return null; } };

  const j = cli("list", "--registry", "--registry-url", URL_PROPRIA, "--json");
  const o = json(j);
  check("--json: ok, o registry e as marcas de cada motor", j.status === 0 && o?.ok === true && o.registry === URL_PROPRIA && o.engines.map((e) => `${e.name}:${e.marca}`).join() === "alfa:igual,beta:difere,gama:novo,delta:novo,epsilon:novo,zeta:novo", j.stdout.slice(0, 400) + j.stderr);
  const d = json(cli("list", "--registry", "--json"));
  check("sem --registry-url consulta o registry público (a URL de DEFAULT_REGISTRY_URL)", d?.ok === true && d.registry === DEFAULT_REGISTRY_URL && d.engines.length === 6, JSON.stringify(d)?.slice(0, 200));
  const ja = json(cli("list", "--registry", "--apps", "--registry-url", URL_PROPRIA, "--json"));
  check("--apps acrescenta os apps do registry com a marca", ja?.apps?.map((a) => `${a.name}:${a.marca}`).join() === "app-a:difere,app-b:novo", JSON.stringify(ja?.apps));

  const t = cli("list", "--registry", "--registry-url", URL_PROPRIA);
  check("texto: uma linha por motor com a marca (igual, DIFERE com a embarcada, NOVO com o caminho para instalar)", t.status === 0
    && /alfa\s+v1\.0\.0.*igual/.test(t.stdout) && /beta\s+v1\.1\.0.*DIFERE.*v1\.0\.0/.test(t.stdout) && /gama\s+v1\.0\.0.*NOVO.*atualize o kit/.test(t.stdout)
    && /delta .*fora|fora .*delta/.test(t.stdout.replace(/\n/g, " ")) && /epsilon.*pending-release/.test(t.stdout) && /zeta.*RECUSADO/.test(t.stdout), t.stdout + t.stderr);
  const ta = cli("list", "--registry", "--apps", "--registry-url", URL_PROPRIA);
  check("texto com --apps: as mesmas linhas e depois as dos apps", ta.stdout.startsWith(t.stdout) && /app-b\s+v1\.0\.0.*NOVO/.test(ta.stdout), ta.stdout);

  const falha = cli("list", "--registry", "--registry-url", "https://fora.exemplo.test/manifest.json");
  check("registry que não responde: exit 1, FALHOU com o motivo e nenhum motor listado", falha.status === 1 && /FALHOU list --registry: registry inacessível/.test(falha.stderr) && !/alfa|beta/.test(falha.stdout), `${falha.status} ${falha.stdout}${falha.stderr}`);
  const falhaJson = cli("list", "--registry", "--registry-url", "https://fora.exemplo.test/manifest.json", "--json");
  check("--json na falha: exit 1 e { ok:false, reason } na saída, sem lista", falhaJson.status === 1 && json(falhaJson)?.ok === false && /registry inacessível/.test(json(falhaJson).reason) && !("engines" in json(falhaJson)), falhaJson.stdout + falhaJson.stderr);

  const ruim = cli("list", "--registry", "--apps", "--registry-url", URL_RUIM);
  check("texto: platforms que não é lista sai como linha RECUSADO, sem quebrar o comando (exit 0)", ruim.status === 0 && /nulo .*RECUSADO: .*platforms/.test(ruim.stdout) && /app-nulo .*RECUSADO/.test(ruim.stdout) && /alfa .*igual|alfa .*NOVO/.test(ruim.stdout) && !/TypeError|Cannot read/.test(ruim.stderr), ruim.stdout + ruim.stderr);
  const solta = cli("list", "--registry-url", URL_PROPRIA);
  check("--registry-url sem --registry é recusado, sem consultar nada", solta.status === 1 && /--registry-url só vale com --registry/.test(solta.stderr) && solta.stdout === "", `${solta.status} ${solta.stderr}`);
  const semValor = cli("list", "--registry", "--registry-url");
  check("--registry-url sem valor é recusado como nos outros verbos", semValor.status === 1 && /--registry-url precisa de um valor/.test(semValor.stderr), semValor.stderr);
  const outroVerbo = cli("info", "alfa", "--registry");
  check("--registry não vale nos outros verbos", outroVerbo.status === 1 && /--registry não vale para `info`/.test(outroVerbo.stderr), outroVerbo.stderr);

  const base = json(cli("list", "--json"));
  check("list sem a flag segue como era: ok, platform e engines, sem registry nem marca", Object.keys(base ?? {}).join() === "ok,platform,engines" && base.engines.map((e) => e.name).join() === "alfa,beta" && base.engines.every((e) => !("marca" in e)), JSON.stringify(base)?.slice(0, 200));
  check("o retorno da lib sem a opção é o de antes", Object.keys(listCommand({ bundled: embarcado })).join() === "ok,platform,engines");

  const uso = cli("--help").stdout;
  check("o uso documenta list --registry com --registry-url e --apps", /list --registry \[--registry-url <url>\] \[--apps\] \[--json\]/.test(uso) && /marcado contra o manifest embarcado: NOVO/.test(uso), uso.slice(0, 200));
  check("nada gravado: nem o trust.json nem o cache do descritor", !existsSync(join(KIT_HOME, "trust.json")) && !existsSync(join(RUN, ".engine-kit", "manifest.json")) && !existsSync(join(RUN, ".engine-kit")));
}

console.log("\n-- as pastas reais do dono ficaram como estavam --");
reais.conferir(check);

rmSync(RUN, { recursive: true, force: true });
console.log(`\n== ${failures === 0 ? "TUDO VERDE" : `${failures} FALHA(S)`} ==`);
process.exit(failures === 0 ? 0 : 1);
