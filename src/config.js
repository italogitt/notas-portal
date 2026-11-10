import { join } from "node:path";

// PORTAL_BASE_URL e PASTA_DADOS são opcionais: servem para testes ou para
// guardar os arquivos de estado em outra pasta (ex.: numa VPS).
export const BASE_URL =
  process.env.PORTAL_BASE_URL ??
  "https://portalacademico.ubec.edu.br/FrameHTML/RM/API";
// Padrão: a raiz do projeto (este arquivo fica em src/).
export const PASTA_DADOS =
  process.env.PASTA_DADOS ?? join(import.meta.dirname, "..");
export const ARQUIVO_ESTADO = join(PASTA_DADOS, "estado.json");
export const ARQUIVO_FALHA = join(PASTA_DADOS, "falha.json");
export const ARQUIVO_VIDA = join(PASTA_DADOS, "vida.json");
export const TIMEOUT = 15000;
