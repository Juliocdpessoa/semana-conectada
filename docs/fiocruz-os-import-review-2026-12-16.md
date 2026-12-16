# Fiocruz: atualização por O.S com conferência individual

- A referência funcional passa a ser a O.S, com normalização de espaços e zeros iniciais em identificadores totalmente numéricos.
- A importação compara todas as linhas com a base da obra atual, sem filtros da tela de atividades.
- Novas O.S e alterações começam sem aceite. Cada linha exige Aceitar ou Rejeitar; o botão final grava apenas aceitas.
- A comparação apresenta campo, conteúdo atual e conteúdo da planilha, incluindo alterações para vazio.
- O.S sem número, duplicadas no arquivo, ambíguas na base e linhas inválidas ficam bloqueadas. As demais podem ser avaliadas normalmente.
- O.S sem alterações não são gravadas; ausentes do arquivo não são removidas.
- O salvamento usa o RPC existente `save_continuous_activity`: identidade autenticada, papéis/acesso à obra, validação, versão e histórico no banco permanecem intactos.
- Uma releitura antes da gravação detecta mudanças desde a prévia. O controle de versão do RPC protege atualizações concorrentes. Novas inclusões usam chave determinística por O.S, sem reutilizar a antiga chave composta.
- Cada O.S é salva separadamente. Em falha, as confirmadas são identificadas; o usuário deve refazer a conferência, sem repetição automática de uma escrita de resultado incerto.
- Nenhuma migração, IA Lovable, alteração de dados de produção ou publicação é necessária para desenvolver esta tela. Publicação ainda depende de solicitação.

## Verificação

Testes de conciliação: O.S como chave, alterações de S.S/orçamento/descrição, novas, iguais, apagamento por campo vazio, duplicidades nas duas fontes, O.S ausente, preservação dos dados originais, datas inválidas por linha e normalização de espaço na data.

Verificação local: suíte Node, TypeScript e build Vite. Não foi feito teste autenticado no navegador nem importação real neste desenvolvimento.
