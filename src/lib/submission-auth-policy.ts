type SessionResult = {
  data: { session: { access_token: string; expires_at?: number } | null };
  error?: unknown;
};

export const SUBMISSION_SESSION_MESSAGE = 'Não foi possível confirmar sua sessão. Nada foi enviado. Seu formulário foi mantido; entre novamente no NEXO e tente enviar. Não é necessário resetar sua senha.';
export const SUBMISSION_CONNECTION_MESSAGE = 'Não foi possível verificar sua sessão agora. Nada foi enviado. Mantenha o formulário aberto e tente novamente quando a conexão voltar.';

// Validate before the mutation; never retry the write or reuse a cached token.
export async function submissionAuthHeaders(
  readSession: () => PromiseLike<SessionResult>,
  timeoutMs = 35000,
): Promise<{ Authorization: string }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let result: SessionResult;
  try {
    result = await Promise.race([
      Promise.resolve().then(readSession),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(SUBMISSION_CONNECTION_MESSAGE)), timeoutMs);
      }),
    ]);
  } catch {
    throw new Error(SUBMISSION_CONNECTION_MESSAGE);
  } finally {
    clearTimeout(timer);
  }
  if (result.error) throw new Error(SUBMISSION_CONNECTION_MESSAGE);
  const session = result.data.session;
  const token = session?.access_token;
  if (!session || !token || token.length > 16384 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)
    || !Number.isFinite(session.expires_at) || session.expires_at! * 1000 <= Date.now()) {
    throw new Error(SUBMISSION_SESSION_MESSAGE);
  }
  return { Authorization: `Bearer ${token}` };
}
