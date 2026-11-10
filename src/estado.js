import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { ARQUIVO_ESTADO, ARQUIVO_FALHA } from "./config.js";
import { FalhaMonitor } from "./erros.js";

// ---------- Notas registradas (estado.json) ----------

export function lerEstadoAnterior() {
  if (!existsSync(ARQUIVO_ESTADO)) return null;

  try {
    return JSON.parse(readFileSync(ARQUIVO_ESTADO, "utf8"));
  } catch {
    throw new FalhaMonitor(
      "estado.json ilegível",
      "O arquivo estado.json existe mas não pôde ser lido como JSON.",
    );
  }
}

export function gravarEstado(notas) {
  writeFileSync(ARQUIVO_ESTADO, JSON.stringify(notas, null, 2));
}

// ---------- Controle de avisos de falha (falha.json) ----------

export function lerFalhaAnterior() {
  if (!existsSync(ARQUIVO_FALHA)) return null;

  try {
    return JSON.parse(readFileSync(ARQUIVO_FALHA, "utf8"));
  } catch {
    return null;
  }
}

export function existeFalha() {
  return existsSync(ARQUIVO_FALHA);
}

export function gravarFalha(falha) {
  writeFileSync(ARQUIVO_FALHA, JSON.stringify(falha, null, 2));
}

export function removerFalha() {
  rmSync(ARQUIVO_FALHA, { force: true });
}
