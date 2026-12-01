# Correção da posição de Observações

Erro confirmado: a célula de Observações foi inserida antes de Área/Especialidade, enquanto seu cabeçalho estava antes de Responsável. Causava deslocamento visual para planning/admin; nenhum dado foi gravado em campo errado por essa renderização.

Pedido posterior do usuário: posicionar ao lado de Status. Cabeçalho e célula movidos para imediatamente após Status e antes de Status SAP. Mantida a condição isPlanning nas duas posições, largura e prévia limitadas, leitor completo e comportamento móvel. Sem alterações de dados, edições ou permissões.

Teste novo de ordem de colunas reproduziu a falha antes da correção. Após ajuste, os três testes focados passaram, conferindo também que Observações fica após Status e antes de SAP tanto no cabeçalho quanto no corpo. diff --check passou. Implementação ainda não publicada. Inspeção visual em navegador não realizada.
