// Erro "conhecido": algo que o monitor detectou e sabe descrever.
export class FalhaMonitor extends Error {
  constructor(tipo, mensagem) {
    super(mensagem);
    this.tipo = tipo;
  }
}

// Erro ao falar com o próprio Discord: só pode ser registrado no terminal.
export class FalhaDiscord extends Error {}

export const DICAS = {
  "login recusado": "Confira se a senha do portal mudou ou expirou.",
  "configuração incompleta": "Confira o arquivo .env.",
  "portal fora do ar": "Pode ser instabilidade do portal ou da internet.",
  "tempo esgotado": "Pode ser instabilidade do portal ou da internet.",
  "resposta não é JSON": "O portal pode ter mudado ou estar em manutenção.",
  "formato inesperado": "O portal pode ter mudado; o script talvez precise de ajuste.",
  "sem períodos": "Pode ser período de férias ou mudança no portal.",
  "sem notas": "Pode ser início de semestre ou mudança no portal.",
};
