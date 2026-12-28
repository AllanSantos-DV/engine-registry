// engine-kit/artefatos.mjs — o sha256 de cada artefato que o `ensure` conferiu (assinatura e versão) ao instalar, para o `lock` não depender de sidecar solto.
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {dirname, join} from "node:path";
import {trustPath} from "./trust.mjs";

const arquivo = (name, version) => join(dirname(trustPath()), "artefatos", `${name}-${version}.sha256`);

/** Guarda o sha256 (a primeira palavra do sidecar `.sha256`) do artefato instalado. Lança se não grava. */
export function registrarArtefato(name, version, sidecar) {
  const destino = arquivo(name, version);
  mkdirSync(dirname(destino), {recursive: true});
  writeFileSync(destino, String(sidecar).trim().split(/\s+/)[0].toLowerCase());
}

/** O sha256 registrado para o motor nessa versão, ou undefined. */
export function artefatoRegistrado(name, version) {
  try {
    const h = readFileSync(arquivo(name, version), "utf8").trim();
    return /^[0-9a-f]{64}$/.test(h) ? h : undefined;
  } catch {return undefined;}
}
