# Validação de sessão antes da solicitação de hora extra

O erro “Unauthorized: No bearer token” é lançado pelo middleware de identidade antes do handler e, portanto, antes da inserção. O attacher global gerado permite continuar sem Authorization quando getSession não retorna sessão. O cadastro consultado estava aprovado; não foi encontrado diagnóstico central associado nas últimas 24 horas. Isso não comprova por que o navegador ficou sem sessão.

Foi adicionada proteção client-side específica a createOvertimeRequest, em arquivo próprio, sem editar arquivos gerados. A proteção consulta a sessão pelo SDK, exige token JWT com formato limitado e expiração futura, e envia Authorization explicitamente. Erro, sessão ausente ou timeout bloqueiam o envio antes da mutação com mensagem orientando recuperação sem reset. O SDK mantém a responsabilidade de renovação; não há refresh explícito, logout, limpeza de sessão, token de telemetria como fallback ou repetição da escrita.

Apenas consultas de sessão em andamento são compartilhadas; um timeout não descarta a operação pendente nem inicia outra renovação. Não há cache de token ou concessão. As regras de identidade, senha, aprovação, papel e obra no servidor continuam sendo executadas. O rascunho e o modal existentes só são limpos após sucesso confirmado.

Testes cobrem token válido, sessão ausente, token expirado/malformado/grande, erro do SDK, exceção, timeout, compartilhamento da operação em andamento, manutenção das verificações do servidor e do rascunho. Nenhuma solicitação real foi criada para testar. A causa da perda da sessão no computador relatado permanece não confirmada.
